//! What a Set switch has to build: a pure diff of the wanted chains against the
//! ones already requested. "Keep only what differs, as today" lives here.
//!
//! A slot is KEPT only when its components, their modules AND their preset
//! blobs all match the baseline: a kept instance is not touched at all, so a
//! differing blob needs a fresh instance — built off-thread, which is now cheap
//! for the audio thread — instead of a preset write inside the callback.

use crate::chain_loader::{CompSpec, Target};
use crate::chain_slots::{bus_of_slot, master_index, DOC_SLOTS, MOVY_CHAINS, SEND_COMPONENT};
use crate::master_chain::fx_position;
use std::collections::HashMap;

/// One record of `chains.json` as the engine serialises it.
#[derive(Clone, Debug, Default)]
pub struct Item {
    pub slot: usize,
    pub comp: String,
    pub module: String,
    pub state: String,
    pub mix: String,
    pub lfo: String,
}

#[derive(Debug, Default)]
pub struct Plan {
    pub build: Vec<(Target, Vec<CompSpec>)>,
    pub clear: Vec<Target>,
    pub keep: Vec<Target>,
}

pub fn target_of(slot: usize) -> Option<Target> {
    if slot < MOVY_CHAINS {
        Some(Target::Track(slot))
    } else if let Some(b) = bus_of_slot(slot) {
        Some(Target::Bus(b))
    } else if slot == master_index() {
        Some(Target::Master)
    } else {
        None
    }
}

/// Whether a component may live at `slot` (the master takes four FX, a bus one).
pub fn valid(slot: usize, comp: &str) -> bool {
    match target_of(slot) {
        Some(Target::Track(_)) => true,
        Some(Target::Bus(_)) => comp == SEND_COMPONENT,
        Some(Target::Master) => fx_position(comp).is_some(),
        None => false,
    }
}

/// The wanted components of one slot, in document order.
pub fn wanted_of(items: &[Item], slot: usize) -> Vec<CompSpec> {
    items.iter()
        .filter(|i| i.slot == slot && !i.module.is_empty() && valid(slot, &i.comp))
        .map(|i| CompSpec { component: i.comp.clone(), module: i.module.clone(), state: i.state.clone() })
        .collect()
}

/// `(slot, component) -> preset blob` out of a serialised chains document.
pub fn baseline_states(doc: &str) -> HashMap<(usize, String), String> {
    let mut m = HashMap::new();
    for c in crate::chain_state::parse_items(doc).unwrap_or_default().chunks(6) {
        if let Ok(slot) = c[0].parse::<usize>() {
            m.insert((slot, c[1].clone()), c[3].clone());
        }
    }
    m
}

/// `desired` is indexed by slot. `baseline` is `None` when the current states
/// are unknown (a restore is still in flight): nothing is then kept.
pub fn plan(items: &[Item], desired: &[Vec<(String, String)>],
            baseline: Option<&HashMap<(usize, String), String>>) -> Plan {
    let mut p = Plan::default();
    for slot in 0..DOC_SLOTS {
        let Some(t) = target_of(slot) else { continue };
        let want = wanted_of(items, slot);
        let have = desired.get(slot).map(|v| v.as_slice()).unwrap_or(&[]);
        if want.is_empty() {
            if !have.is_empty() { p.clear.push(t); }
            continue;
        }
        let same = baseline.is_some_and(|b| {
            want.len() == have.len()
                && want.iter().all(|w| {
                    have.iter().any(|(c, m)| *c == w.component && *m == w.module)
                        && b.get(&(slot, w.component.clone())).map_or("", |s| s.as_str()) == w.state
                })
        });
        if same { p.keep.push(t); } else { p.build.push((t, want)); }
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(slot: usize, comp: &str, module: &str, state: &str) -> Item {
        Item { slot, comp: comp.into(), module: module.into(), state: state.into(), ..Default::default() }
    }

    fn desired(rows: &[(usize, &str, &str)]) -> Vec<Vec<(String, String)>> {
        let mut d = vec![Vec::new(); DOC_SLOTS];
        for (s, c, m) in rows { d[*s].push((c.to_string(), m.to_string())); }
        d
    }

    fn base(rows: &[(usize, &str, &str)]) -> HashMap<(usize, String), String> {
        rows.iter().map(|(s, c, st)| ((*s, c.to_string()), st.to_string())).collect()
    }

    #[test]
    fn only_slots_that_differ_are_built() {
        let d = desired(&[(0, "synth", "obxd"), (1, "synth", "plaits")]);
        let b = base(&[(0, "synth", ""), (1, "synth", "")]);
        let items = [item(0, "synth", "obxd", ""), item(1, "synth", "dexed", "")];
        let p = plan(&items, &d, Some(&b));
        assert_eq!(p.keep, vec![Target::Track(0)]);
        assert_eq!(p.build.len(), 1);
        assert_eq!(p.build[0].0, Target::Track(1));
        assert!(p.clear.is_empty());
    }

    #[test]
    fn a_slot_the_new_set_does_not_name_is_cleared_not_built() {
        let d = desired(&[(2, "synth", "obxd")]);
        let p = plan(&[], &d, Some(&base(&[])));
        assert_eq!(p.clear, vec![Target::Track(2)]);
        assert!(p.build.is_empty() && p.keep.is_empty());
    }

    #[test]
    fn same_module_with_another_preset_is_rebuilt() {
        let d = desired(&[(0, "synth", "obxd")]);
        let p = plan(&[item(0, "synth", "obxd", "blobB")], &d, Some(&base(&[(0, "synth", "blobA")])));
        assert_eq!(p.build.len(), 1, "a changed preset needs a fresh instance");
    }

    #[test]
    fn unknown_baseline_keeps_nothing_and_a_bus_takes_only_its_component() {
        let d = desired(&[(0, "synth", "obxd")]);
        let p = plan(&[item(0, "synth", "obxd", "")], &d, None);
        assert!(p.keep.is_empty() && p.build.len() == 1);
        let bus = crate::chain_slots::send_index(0);
        let q = plan(&[item(bus, "synth", "x", ""), item(bus, SEND_COMPONENT, "mverb", "")], &desired(&[]), None);
        assert_eq!(q.build[0].0, Target::Bus(0));
        assert_eq!(q.build[0].1.len(), 1, "a send never holds a synth");
    }

    #[test]
    fn the_master_takes_only_its_four_fx_and_the_import_mark_is_not_built() {
        let m = master_index();
        let q = plan(&[item(m, "fx1", "a", ""), item(m, "synth", "b", ""), item(m, "imp", "1", "")],
                     &desired(&[]), None);
        assert_eq!(q.build[0].1.len(), 1);
    }
}
