#!/bin/sh
# Smoke test of web-dev.sh: library, state, an op that persists, 401 without PIN.
# `smoke.sh --demo`: the same server on the generated demo library (>=10 Sets, clips
# with notes, brains with repeated steps, setlists) instead.
HERE=$(cd "$(dirname "$0")" && pwd)
HOST=$(dirname "$HERE")
LIB="$HOST/build/web-dev-lib"
LOG="$HOST/build/web-dev-smoke.log"
export WEB_DEV_PIN=1234
U=http://127.0.0.1:7750

if [ "$1" = "--demo" ]; then
    LIB="$HOST/build/web-dev-demo-lib"
    "$HERE/web-dev.sh" --demo > "$LOG" 2>&1 &
    PID=$!
    cleanup() { kill "$PID" 2>/dev/null; pkill -P "$PID" 2>/dev/null; pkill -f "build/web-dev $LIB" 2>/dev/null; wait 2>/dev/null; }
    fail() { echo "FAIL: $1"; tail -5 "$LOG"; cleanup; exit 1; }
    i=0; until curl -s -o /dev/null "$U/" 2>/dev/null; do i=$((i+1)); [ $i -gt 150 ] && fail "server did not start"; sleep 0.2; done
    H="X-Pin: $WEB_DEV_PIN"
    LIBJ=$(curl -s -H "$H" "$U/api/library")
    STATE=$(curl -s -H "$H" "$U/api/state")
    node -e '
const lib=JSON.parse(process.argv[1]), st=JSON.parse(process.argv[2]);
if(lib.sets.length<10) throw "need >=10 Sets, got "+lib.sets.length;
if(!lib.sets.some(s=>s.parent)) throw "no nested duplicates";
let rep=0, clips=0;
for(const s of lib.sets){ const b=st.brains[s.id]; if(b) for(const g of b.songs) if(new Set(g.order).size<g.order.length) rep++; }
if(rep<5) throw "few songs with repeated steps: "+rep;
if(!Array.isArray(st.setlists)||st.setlists.length<4||st.setlists.some(l=>l.songs.length<5)) throw "setlists missing";
process.stdout.write(lib.sets.length+" sets, "+rep+" songs with repeats\n");
' "$LIBJ" "$STATE" || fail "demo library/state checks"
    # every Set with clips must serve notes
    for id in $(node -e 'JSON.parse(process.argv[1]).sets.filter(s=>s.clips>0).forEach(s=>console.log(s.id))' "$LIBJ"); do
        curl -s -H "$H" "$U/api/set/$id" | node -e '
let t="";process.stdin.on("data",d=>t+=d).on("end",()=>{const o=JSON.parse(t);
if(!o.bpm||!o.clips.length||!o.clips.some(c=>c.notes.length>0)) process.exit(1);});' || fail "Set $id has no clips with notes"
    done
    cleanup
    echo OK
    exit 0
fi
rm -rf "$LIB"
"$HERE/web-dev.sh" > "$LOG" 2>&1 &
PID=$!
cleanup() { kill "$PID" 2>/dev/null; pkill -P "$PID" 2>/dev/null; pkill -f "build/web-dev $LIB" 2>/dev/null; wait 2>/dev/null; }
fail() { echo "FAIL: $1"; tail -5 "$LOG"; cleanup; exit 1; }
i=0; until curl -s -o /dev/null "$U/" 2>/dev/null; do i=$((i+1)); [ $i -gt 150 ] && fail "server did not start"; sleep 0.2; done
H="X-Pin: $WEB_DEV_PIN"
[ "$(curl -s -o /dev/null -w %{http_code} "$U/api/state")" = 401 ] || fail "no pin should be 401"
[ "$(curl -s -o /dev/null -w %{http_code} -H "$H" "$U/api/library")" = 200 ] || fail "library not 200"
curl -s -H "$H" "$U/api/library" | grep -q 0b986950-53ae-43ec-b6d7-61c81daa39fb || fail "library lacks real Sets"
SET=0b986950-53ae-43ec-b6d7-61c81daa39fb
F="$LIB/Sets/$SET/ui-state.json"
BEFORE=$(cksum < "$F")
curl -s -H "$H" "$U/api/state" | grep -q '"brains"' || fail "state has no brains"
# add a song to be sure the Set has one, then set its BPM
CODE=$(curl -s -o /dev/null -w %{http_code} -H "$H" -d "{\"op\":\"songAdd\",\"set\":\"$SET\",\"id\":1}" "$U/api/op")
[ "$CODE" = 200 ] || [ "$CODE" = 202 ] || fail "songAdd POST gave $CODE"
sleep 0.5
N=$(node -e 'const s=JSON.parse(process.argv[1]);console.log(s.brains[process.argv[2]].songs.length-1)' "$(curl -s -H "$H" "$U/api/state")" "$SET")
CODE=$(curl -s -o /dev/null -w %{http_code} -H "$H" -d "{\"op\":\"songSet\",\"set\":\"$SET\",\"song\":$N,\"field\":\"bpm\",\"value\":133.5,\"id\":2}" "$U/api/op")
[ "$CODE" = 200 ] || [ "$CODE" = 202 ] || fail "bpm POST gave $CODE"
sleep 0.5
S=$(curl -s -H "$H" "$U/api/state")
node -e 'const s=JSON.parse(process.argv[1]);const r=s.lastOps.at(-1);process.exit(s.brains[process.argv[2]].songs[+process.argv[3]].bpm===133.5&&r.ok?0:1)' "$S" "$SET" "$N" || fail "state does not show bpm 133.5: $S"
[ "$BEFORE" != "$(cksum < "$F")" ] || fail "copy file unchanged"
grep -q '133.5' "$F" || fail "bpm not in copy file"
cleanup
echo OK
