//! One Set's files, owned by the engine.
//!
//! `host_write_file` is fopen("w")+fwrite+fclose — no rename, no fsync, no
//! unlink — which is why `persist-store.ts` had to build crash-safety out of
//! redundancy: two rotating shadows and a read-back-and-compare whose own
//! comment concedes "that is not fsync — it cannot prove the bytes reached
//! flash". Rust has the real primitives, so the canonical file arrives by
//! rename and the shadows stop being written.
//!
//! They are still READ. A device carries Sets written by every movy it has
//! ever run, and the precedence between those copies is load-bearing — see
//! `legacy_canonical_with_content_beats_a_higher_shadow`.

use crate::set_envelope::{parse, wrap, Parsed, BLANK_STATE};
use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

/* The engine runs as root, inside Move's audio process; movy's UI runs as
 * `ableton`, in the manager process. So anything the engine creates with
 * default permissions locks the other half out of its own Set directory — and
 * the UI still writes `ui-state.json` beside these files, and the device
 * fixture writes the Set too. Measured: `ableton` could not overwrite a root-owned `seq-state.json`,
 * which is what aborted nine device suites at `test_set_begin`.
 *
 * Group- and world-writable is the price of two processes owning one
 * directory. Nothing here is a secret, and the alternative is a Set only one
 * half of movy can save. */
const DIR_MODE: u32 = 0o777;
const FILE_MODE: u32 = 0o666;

/// `mkdir -p`, left writable by both halves.
pub(crate) fn ensure_dir(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|e| format!("mkdir {path:?}: {e}"))?;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(DIR_MODE));
    Ok(())
}

pub struct SetStore {
    pub root: PathBuf,
}

/// Content worth a file. A Set the user merely visited must leave no trace:
/// `setHasState` and `findInheritCandidates` both read existence directly, so
/// a file meaning "visited" would make every switch look like a rename.
pub fn is_blank(payload: &str, chains: &str) -> bool {
    payload.len() <= BLANK_STATE.len() && chains.trim() == "0"
}

/// Anything a user would miss: a clip, or a module on any chain (a track, a
/// send, the master). Tempo, scale and the master's import mark are not —
/// a Set holding only those is EMPTY, is never written, and is dropped from the
/// library when the user leaves it.
pub fn has_content(payload: &str, chains: &str) -> bool {
    if crate::version_index::count_clips(payload) > 0 { return true; }
    /* Read flat: chains.json has had 5- and 6-field records, and the only
     * document that is NOT content is the master's import mark on its own. An
     * unreadable file counts as content — a Set is never thrown away on the
     * strength of a file we could not read. */
    match crate::chain_state::parse_items_n(chains, 1) {
        Some(items) => !(items.is_empty()
            || (items.len() == 6 && items[1] == crate::master_chain::IMPORT_MARK)),
        None => !matches!(chains.trim(), "" | "0"),
    }
}

/// Write-temp → fsync → rename. The rename is atomic, so a reader never sees a
/// partial canonical file — the thing the two shadows existed to survive.
pub(crate) fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    let tmp = path.with_extension("writing");
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("create {tmp:?}: {e}"))?;
        /* Set on the temp file, so the mode arrives with the rename rather than
         * in a window after it. */
        let _ = f.set_permissions(fs::Permissions::from_mode(FILE_MODE));
        f.write_all(content.as_bytes()).map_err(|e| format!("write {tmp:?}: {e}"))?;
        f.sync_all().map_err(|e| format!("fsync {tmp:?}: {e}"))?;
    }
    fs::rename(&tmp, path).map_err(|e| format!("rename {tmp:?} -> {path:?}: {e}"))
}

impl SetStore {
    pub fn new(root: &str) -> Self {
        SetStore { root: PathBuf::from(root) }
    }

    pub fn set_dir(&self, uuid: &str) -> PathBuf {
        self.root.join(if uuid.is_empty() { "_default" } else { uuid })
    }
    pub fn state_path(&self, uuid: &str) -> PathBuf {
        self.set_dir(uuid).join("seq-state.json")
    }
    pub fn shadow_path(&self, uuid: &str, slot: u8) -> PathBuf {
        self.set_dir(uuid).join(format!("seq-state.{slot}.json"))
    }
    pub fn chains_path(&self, uuid: &str) -> PathBuf {
        self.set_dir(uuid).join("chains.json")
    }

    /// Does this Set own state? Existence only — the UI asks the same question
    /// of the same paths through `host_file_exists`, and the two must agree
    /// without either of them parsing anything.
    pub fn has_state(&self, uuid: &str) -> bool {
        self.state_path(uuid).exists() || self.chains_path(uuid).exists()
    }

    pub fn read_best(&self, uuid: &str) -> Option<Parsed> {
        let canon = fs::read_to_string(self.state_path(uuid)).ok().and_then(|s| parse(&s));

        /* A canonical with no envelope was written by a build predating it, and
         * such a build never touches the shadows — so with real content it is
         * necessarily NEWER than any shadow, however high that shadow's
         * generation. Ordering it by generation would silently restore the
         * pre-downgrade Set over the user's later work.
         *
         * "Real content" is the guard against the other reading of the same
         * bytes: a canonical torn down past its `gen` line also parses as
         * legacy, but only as the bare tag, and must fall through instead. */
        if let Some(c) = &canon {
            if c.legacy && c.payload.len() > BLANK_STATE.len() {
                return canon;
            }
        }

        let mut best = canon;
        for slot in [1u8, 2] {
            if let Some(c) = fs::read_to_string(self.shadow_path(uuid, slot)).ok().and_then(|s| parse(&s)) {
                if best.as_ref().map_or(true, |b| c.gen > b.gen) {
                    best = Some(c);
                }
            }
        }
        best
    }

    pub fn read_chains(&self, uuid: &str) -> Option<String> {
        fs::read_to_string(self.chains_path(uuid)).ok()
    }

    /// The Set's BASE snapshot: the chain document the user chose as "how this
    /// Set starts" (`chains.base.json`, same format as `chains.json`). Written
    /// only by `ensure_base` (first open) and `save_base` (the user's gesture).
    pub fn base_path(&self, uuid: &str) -> PathBuf {
        self.set_dir(uuid).join("chains.base.json")
    }

    /// The base, only when it is a document this build can read. A torn or
    /// foreign file is NOT a base: the open falls back to the live chains
    /// rather than loading nothing.
    pub fn read_base(&self, uuid: &str) -> Option<String> {
        let raw = fs::read_to_string(self.base_path(uuid)).ok()?;
        crate::chain_state::parse_items_n(&raw, 1)?;
        Some(raw)
    }

    /// The chains an OPEN restores: the base for everything a user plays with
    /// (the tracks' modules, their states, mixers and LFOs, and the sends),
    /// else the live `chains.json` (a Set that predates the base).
    ///
    /// The MASTER chain is never taken from the base: the KO FX that lives
    /// there keeps the per-Set saving it already had, so its records still come
    /// from the live file.
    pub fn read_open_chains(&self, uuid: &str) -> Option<String> {
        let Some(base) = self.read_base(uuid) else { return self.read_chains(uuid) };
        let live = self.read_chains(uuid);
        let mi = crate::chain_slots::master_index().to_string();
        /* A base in an older record width has no master records to separate. */
        let Some(b) = crate::chain_state::parse_items(&base) else { return Some(base) };
        let l = live.as_deref().and_then(crate::chain_state::parse_items);
        let mut items: Vec<String> = Vec::new();
        for c in b.chunks(crate::chain_state::FIELDS) {
            if c[0] != mi { items.extend_from_slice(c); }
        }
        for c in l.iter().flat_map(|v| v.chunks(crate::chain_state::FIELDS)) {
            if c[0] == mi { items.extend_from_slice(c); }
        }
        Some(crate::chain_state::pack(&items))
    }

    /// First open: a Set with chains but no base gets one from them, so a base
    /// always exists once a Set has been opened. Never overwrites, and never
    /// copies a file that does not parse.
    pub fn ensure_base(&self, uuid: &str) -> bool {
        if self.base_path(uuid).exists() { return false; }
        let Some(live) = self.read_chains(uuid) else { return false };
        if crate::chain_state::parse_items_n(&live, 1).is_none() { return false; }
        atomic_write(&self.base_path(uuid), &live).is_ok()
    }

    /// The user's gesture: the live chains become the base. Atomic, and
    /// refused for a file that does not parse (it would poison every open).
    pub fn save_base(&self, uuid: &str) -> bool {
        let Some(live) = self.read_chains(uuid) else { return false };
        if crate::chain_state::parse_items_n(&live, 1).is_none() { return false; }
        atomic_write(&self.base_path(uuid), &live).is_ok()
    }

    pub fn write(&self, uuid: &str, payload: &str, gen: u32, chains: &str) -> Result<(), String> {
        /* An empty Set is never saved. One that HAS files is, though: that is
         * a Set the user just emptied, and skipping the write would bring the
         * old content back on the next open. */
        if is_blank(payload, chains) || (!has_content(payload, chains) && !self.has_state(uuid)) {
            return Ok(());
        }
        ensure_dir(&self.set_dir(uuid))?;
        /* Neither half is rewritten with bytes it already holds. One save
         * carries both, and the chains settle a beat after the sequence does —
         * so without this, a Set that had only finished loading its modules
         * rewrote its sequence too, at a new generation, on every open. A
         * device run caught it: the bytes `test-versions.sh` adopted were not
         * the bytes still on disk a moment later. */
        if fs::read_to_string(self.state_path(uuid)).ok().and_then(|s| parse(&s))
            .map_or(true, |p| p.payload != payload)
        {
            atomic_write(&self.state_path(uuid), &wrap(payload, gen))?;
        }
        if self.read_chains(uuid).as_deref() != Some(chains) {
            atomic_write(&self.chains_path(uuid), chains)?;
        }
        Ok(())
    }

    /// Give up this Set's state without giving up its history. `remove_dir_all`
    /// on the whole directory would take `v/` with it — deleting the record at
    /// the one moment the user is destroying the thing it records.
    pub fn blank_files(&self, uuid: &str) {
        for p in [self.state_path(uuid), self.chains_path(uuid),
                  self.shadow_path(uuid, 1), self.shadow_path(uuid, 2),
                  self.base_path(uuid)] {
            let _ = fs::remove_file(p);
        }
    }

    /// Copy-on-inherit: Move's Copy/Paste makes "X Copy" with no movy state of
    /// its own. The UI names the source — that is name policy, and it stays in
    /// `set-inherit.ts` — and the engine moves the bytes. A seed lands at
    /// generation 1 so the copy owns its own sequence from here on.
    pub fn seed(&self, dst: &str, src: &str) -> bool {
        let Some(state) = self.read_best(src) else { return false };
        let chains = self.read_chains(src).unwrap_or_else(|| "0\n".to_string());
        self.write(dst, &state.payload, 1, &chains).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp(name: &str) -> SetStore {
        let d = std::env::temp_dir().join(format!("movy-set-store-{name}"));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        SetStore::new(d.to_str().unwrap())
    }

    const GOOD: &str = "movy1\nbpm 12000\ncl 0 0 16 0 0:24:60:100\n";
    /* A chain document the parser accepts: one 6-field record. */
    fn doc(comp: &str, module: &str) -> String {
        crate::chain_state::pack(&["0".into(), comp.into(), module.into(), "".into(), "1.0000,0.0000,0".into(), "".into()])
    }
    const CHAINS: &str = "5\n1\n0\n5\nsynth\n10\nnoisemaker\n4\nblob\n15\n1.0000,0.0000,0";

    #[test]
    fn writes_and_reads_back() {
        let s = tmp("rw");
        s.write("u1", GOOD, 1, "0\n").unwrap();
        let got = s.read_best("u1").expect("reads");
        assert_eq!(got.payload, GOOD);
        assert_eq!(got.gen, 1);
    }

    /* The reason the engine owns this at all: the canonical file is never
     * observed half-written, because it arrives by rename. */
    #[test]
    fn never_leaves_a_partial_canonical() {
        let s = tmp("atomic");
        s.write("u1", GOOD, 1, "0\n").unwrap();
        s.write("u1", "movy1\nbpm 14000\n", 2, "0\n").unwrap();
        let raw = fs::read_to_string(s.state_path("u1")).unwrap();
        assert!(parse(&raw).is_some(), "canonical must always parse");
        /* Named files only. An earlier version of this assertion looked for
         * the substring "tmp" while the implementation wrote "seq-state.writing"
         * — it matched nothing and passed against a deliberately broken write. */
        let mut left: Vec<String> = fs::read_dir(s.set_dir("u1")).unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(left, vec!["chains.json".to_string(), "seq-state.json".to_string()],
                   "a completed write leaves exactly the two files it promises");
    }

    /* THE rule from persist-store.ts, and the one that surprises people: a
     * legacy canonical with real content was written by a build predating the
     * envelope, so it is necessarily NEWER than any shadow however high that
     * shadow's generation — the user downgraded, worked, and came back. */
    #[test]
    fn legacy_canonical_with_content_beats_a_higher_shadow() {
        let s = tmp("legacy");
        fs::create_dir_all(s.set_dir("u1")).unwrap();
        fs::write(s.state_path("u1"), GOOD).unwrap();
        fs::write(s.shadow_path("u1", 1), wrap("movy1\nbpm 99000\n", 99)).unwrap();
        let got = s.read_best("u1").expect("reads");
        assert_eq!(got.payload, GOOD, "the legacy canonical must win");
    }

    /* The other reading of the same bytes: a canonical torn down past its `gen`
     * line also parses as legacy, but only as the bare tag. That must fall
     * through to the shadows rather than blank the Set. */
    #[test]
    fn bare_tag_canonical_falls_through_to_shadows() {
        let s = tmp("baretag");
        fs::create_dir_all(s.set_dir("u1")).unwrap();
        fs::write(s.state_path("u1"), BLANK_STATE).unwrap();
        fs::write(s.shadow_path("u1", 1), wrap(GOOD, 5)).unwrap();
        assert_eq!(s.read_best("u1").expect("reads").payload, GOOD);
    }

    #[test]
    fn torn_canonical_recovers_from_the_newest_shadow() {
        let s = tmp("recover");
        fs::create_dir_all(s.set_dir("u1")).unwrap();
        fs::write(s.state_path("u1"), "movy1\ngen 9\ntruncated").unwrap();
        fs::write(s.shadow_path("u1", 1), wrap("movy1\nbpm 11000\n", 3)).unwrap();
        fs::write(s.shadow_path("u1", 2), wrap(GOOD, 4)).unwrap();
        assert_eq!(s.read_best("u1").expect("reads").gen, 4);
    }

    /* Spec §5: a Set the user merely visited must leave NO trace, or every
     * switch reads as a Set-with-state and the deleted-Set bug returns. */
    #[test]
    fn a_blank_set_writes_nothing() {
        let s = tmp("blank");
        s.write("u1", BLANK_STATE, 1, "0\n").unwrap();
        assert!(!s.set_dir("u1").exists(), "no directory for an empty Set");
        assert!(!s.has_state("u1"));
    }

    /* Content is a clip or a module. Tempo, a lane label or the master's
     * import mark alone are not; an unreadable chains file is, because a Set
     * is never thrown away on the strength of a file nobody could read. */
    #[test]
    fn content_is_a_clip_or_a_module() {
        let mi = crate::chain_slots::master_index().to_string();
        let mark = crate::chain_state::pack(&[mi.clone(), "imported".into(), "1".into(), "".into(), "".into(), "".into()]);
        assert!(!has_content("movy1\nbpm 9000\nau 0 1 64 synth:cutoff\n", "0\n"));
        assert!(!has_content(BLANK_STATE, &mark), "the import mark alone is not a module");
        assert!(has_content("movy1\ncl 0 0 16 0 \n", "0\n"), "an empty clip is still a clip");
        assert!(has_content(BLANK_STATE, CHAINS), "an older chains format still counts");
        assert!(has_content(BLANK_STATE, "garbage"), "unreadable counts as content");
    }

    /* An empty Set is never written — but one that HAS files is, or emptying a
     * Set would be undone by the next open. */
    #[test]
    fn an_empty_set_is_never_saved_unless_it_is_being_emptied() {
        let s = tmp("emptysave");
        s.write("u1", "movy1\nbpm 9000\n", 1, "0\n").unwrap();
        assert!(!s.set_dir("u1").exists(), "a new empty Set leaves nothing");
        s.write("u2", "movy1\ncl 0 0 16 0 x\n", 1, "0\n").unwrap();
        s.write("u2", "movy1\nbpm 9000\n", 2, "0\n").unwrap();
        assert_eq!(s.read_best("u2").unwrap().payload, "movy1\nbpm 9000\n", "emptying a Set is saved");
    }

    /* …but chains alone are content: a user who built a chain and played no
     * notes has state worth keeping. */
    #[test]
    fn chains_alone_count_as_state() {
        let s = tmp("chainsonly");
        s.write("u1", BLANK_STATE, 1, CHAINS).unwrap();
        assert!(s.has_state("u1"));
        assert_eq!(s.read_chains("u1").as_deref(), Some(CHAINS));
    }

    /* Two processes own one Set directory: the engine writes as root from
     * Move's audio process, the UI as `ableton` from the manager's. A device
     * sweep proved what default permissions cost — nine suites could not
     * write the fixture over the engine's files. */
    #[test]
    fn what_the_engine_writes_stays_writable_by_the_other_half() {
        use std::os::unix::fs::PermissionsExt;
        let s = tmp("modes");
        s.write("u1", GOOD, 1, CHAINS).unwrap();
        for p in [s.state_path("u1"), s.chains_path("u1")] {
            let mode = fs::metadata(&p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o666, "{p:?} is {mode:o}");
        }
        let mode = fs::metadata(s.set_dir("u1")).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o777, "the directory is {mode:o}");
    }

    /* A save that changes only the chains must leave the sequence file alone.
     * The generation on disk is the proof: bumping it for a Set whose notes
     * did not move is churn, and it is what a device run caught. */
    #[test]
    fn an_unchanged_half_is_not_rewritten() {
        let s = tmp("unchanged");
        s.write("u1", GOOD, 1, "0\n").unwrap();
        s.write("u1", GOOD, 2, CHAINS).unwrap();
        let raw = fs::read_to_string(s.state_path("u1")).unwrap();
        assert!(raw.contains("gen 1"), "the sequence file must be untouched: {raw:?}");
        assert_eq!(s.read_chains("u1").as_deref(), Some(CHAINS), "the chains did change");

        /* …and the other way round: a real edit still lands. */
        s.write("u1", "movy1\nbpm 14000\n", 3, CHAINS).unwrap();
        assert_eq!(s.read_best("u1").unwrap().gen, 3);
    }

    #[test]
    fn first_open_creates_the_base_and_open_prefers_it() {
        let s = tmp("base");
        let chains = &doc("synth", "noisemaker");
        s.write("u1", GOOD, 1, chains).unwrap();
        assert!(s.read_base("u1").is_none());
        assert!(s.ensure_base("u1"), "first open creates the base");
        assert_eq!(s.read_base("u1").as_deref(), Some(chains.as_str()));
        /* The live chains move on; the base does not, and an open restores it. */
        let other = &doc("synth", "other");
        s.write("u1", GOOD, 2, other).unwrap();
        assert!(!s.ensure_base("u1"), "a base is never overwritten by an open");
        assert_eq!(s.read_open_chains("u1").as_deref(), Some(chains.as_str()));
        assert_eq!(s.read_chains("u1").as_deref(), Some(other.as_str()));
        /* The gesture replaces it. */
        assert!(s.save_base("u1"));
        assert_eq!(s.read_open_chains("u1").as_deref(), Some(other.as_str()));
    }

    /* The master chain (where the KO FX lives) keeps its own saving: an open
     * takes its records from the LIVE file, never from the base. */
    #[test]
    fn the_master_chain_is_never_taken_from_the_base() {
        let s = tmp("basemaster");
        let mi = crate::chain_slots::master_index().to_string();
        let rec = |slot: &str, m: &str, st: &str| -> Vec<String> {
            vec![slot.into(), "fx1".into(), m.into(), st.into(), "".into(), "".into()]
        };
        let pk = |v: Vec<Vec<String>>| crate::chain_state::pack(&v.concat());
        let base = pk(vec![rec("0", "synth-a", "BASEST"), rec(&mi, "kofx", "OLDKO")]);
        let live = pk(vec![rec("0", "synth-b", "LIVEST"), rec(&mi, "kofx", "NEWKO")]);
        s.write("u1", GOOD, 1, &base).unwrap();
        assert!(s.ensure_base("u1"));
        s.write("u1", GOOD, 2, &live).unwrap();
        let got = crate::chain_state::parse_items(&s.read_open_chains("u1").unwrap()).unwrap();
        let by = |slot: &str| got.chunks(6).find(|c| c[0] == slot).map(|c| (c[2].clone(), c[3].clone()));
        assert_eq!(by("0"), Some(("synth-a".into(), "BASEST".into())), "tracks come from the base");
        assert_eq!(by(&mi), Some(("kofx".into(), "NEWKO".into())), "the master stays live");
    }

    #[test]
    fn a_set_without_a_base_opens_from_its_live_chains() {
        let s = tmp("nobase");
        let chains = &doc("synth", "noisemaker");
        s.write("u1", GOOD, 1, chains).unwrap();
        assert_eq!(s.read_open_chains("u1").as_deref(), Some(chains.as_str()));
        /* An unreadable base is not a base. */
        fs::write(s.base_path("u1"), "garbage").unwrap();
        assert_eq!(s.read_open_chains("u1").as_deref(), Some(chains.as_str()));
        assert!(!s.save_base("nope"), "nothing to snapshot");
    }

    #[test]
    fn emptying_a_set_drops_its_base() {
        let s = tmp("baseblank");
        s.write("u1", GOOD, 1, &doc("synth", "noisemaker")).unwrap();
        s.ensure_base("u1");
        s.blank_files("u1");
        assert!(!s.base_path("u1").exists());
    }

    #[test]
    fn seed_copies_state_and_chains() {
        let s = tmp("seed");
        s.write("src", GOOD, 4, CHAINS).unwrap();
        assert!(s.seed("dst", "src"));
        let got = s.read_best("dst").expect("reads");
        assert_eq!(got.payload, GOOD);
        assert_eq!(got.gen, 1, "a seed lands at gen 1");
        assert_eq!(s.read_chains("dst").as_deref(), Some(CHAINS));
    }

    #[test]
    fn seed_from_a_missing_source_does_nothing() {
        let s = tmp("seedmiss");
        assert!(!s.seed("dst", "nope"));
        assert!(!s.set_dir("dst").exists());
    }
}
