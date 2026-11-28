//! A bounded single-producer / single-consumer ring: the lock-free handoff
//! between the audio thread and the chain loader's worker.
//!
//! Exactly ONE thread may call `push` and exactly ONE (possibly another) may
//! call `pop`; that contract is what makes two atomics enough. Neither side
//! ever blocks, locks or allocates: `push` hands the value back when the ring
//! is full, so the audio thread decides what to do instead of waiting.

use std::cell::UnsafeCell;
use std::mem::MaybeUninit;
use std::sync::atomic::{AtomicUsize, Ordering};

pub struct Ring<T> {
    buf: Box<[UnsafeCell<MaybeUninit<T>>]>,
    /// Next slot to read (consumer-owned).
    head: AtomicUsize,
    /// Next slot to write (producer-owned).
    tail: AtomicUsize,
}

// SAFETY: a slot is written only by the producer before `tail` is released and
// read only by the consumer after `tail` is acquired; the reverse for `head`.
unsafe impl<T: Send> Sync for Ring<T> {}
unsafe impl<T: Send> Send for Ring<T> {}

impl<T> Ring<T> {
    pub fn new(cap: usize) -> Self {
        let cap = cap.max(1);
        Self {
            buf: (0..cap).map(|_| UnsafeCell::new(MaybeUninit::uninit())).collect(),
            head: AtomicUsize::new(0),
            tail: AtomicUsize::new(0),
        }
    }

    pub fn len(&self) -> usize {
        self.tail.load(Ordering::Acquire).wrapping_sub(self.head.load(Ordering::Acquire))
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Producer side. `Err(v)` when full.
    pub fn push(&self, v: T) -> Result<(), T> {
        let tail = self.tail.load(Ordering::Relaxed);
        if tail.wrapping_sub(self.head.load(Ordering::Acquire)) >= self.buf.len() {
            return Err(v);
        }
        unsafe { (*self.buf[tail % self.buf.len()].get()).write(v) };
        self.tail.store(tail.wrapping_add(1), Ordering::Release);
        Ok(())
    }

    /// Consumer side.
    pub fn pop(&self) -> Option<T> {
        let head = self.head.load(Ordering::Relaxed);
        if head == self.tail.load(Ordering::Acquire) {
            return None;
        }
        let v = unsafe { (*self.buf[head % self.buf.len()].get()).assume_init_read() };
        self.head.store(head.wrapping_add(1), Ordering::Release);
        Some(v)
    }
}

impl<T> Drop for Ring<T> {
    fn drop(&mut self) {
        while self.pop().is_some() {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn fifo_and_full_hands_the_value_back() {
        let r = Ring::new(2);
        assert!(r.push(1).is_ok() && r.push(2).is_ok());
        assert_eq!(r.push(3), Err(3), "full: the caller keeps the value");
        assert_eq!((r.pop(), r.pop(), r.pop()), (Some(1), Some(2), None));
        assert!(r.push(4).is_ok(), "space again after a pop");
    }

    #[test]
    fn two_threads_lose_and_reorder_nothing() {
        let r = Arc::new(Ring::new(8));
        let p = Arc::clone(&r);
        let h = std::thread::spawn(move || {
            for i in 0..20_000u32 {
                let mut v = i;
                while let Err(b) = p.push(v) { v = b; std::thread::yield_now(); }
            }
        });
        let mut next = 0u32;
        while next < 20_000 {
            if let Some(v) = r.pop() { assert_eq!(v, next); next += 1; } else { std::thread::yield_now(); }
        }
        h.join().unwrap();
    }

    #[test]
    fn leftovers_are_dropped_with_the_ring() {
        let d = Arc::new(());
        { let r = Ring::new(4); r.push(Arc::clone(&d)).unwrap(); r.push(Arc::clone(&d)).unwrap(); }
        assert_eq!(Arc::strong_count(&d), 1);
    }
}
