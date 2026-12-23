"""Concurrent runs (W4): a new prompt backgrounds the previous in-flight run instead of
discarding it. Backgrounded runs keep their own timing and record their history; only the
primary run reaches the displays; the most recent backgrounded run is promoted when the
foreground run ends."""
import sys, tempfile, types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from workflow_eta_history import WorkflowETAHistory
from workflow_eta_tracker import WorkflowETATracker

graph = {"m": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "a.safetensors"}},
         "s": {"class_type": "KSampler", "inputs": {"steps": 4, "model": ["m", 0]}}}


def mk(history, clock, pushes):
    server = types.SimpleNamespace(send_sync=lambda event, data, *a, **kw: pushes.append(data))
    return WorkflowETATracker(server, history, find_prompt_fn=lambda pid: (graph, ["s"]),
                              clock=lambda: clock[0], verbose=False, start_thread=False,
                              device="gpu", resident_fn=lambda: frozenset())


with tempfile.TemporaryDirectory() as d:
    h = WorkflowETAHistory(d + "/h.sqlite")
    clock = [0.0]
    pushes = []
    t = mk(h, clock, pushes)

    # Run A starts, then run B starts: A is backgrounded (not discarded), B is primary.
    clock[0] = 0.0
    t._on_start({"prompt_id": "A"})
    t._on_executing({"prompt_id": "A", "node": "s"})
    clock[0] = 5.0
    t._on_start({"prompt_id": "B"})
    assert t.run.prompt_id == "B" and set(t.backgrounded) == {"A"}
    assert t.backgrounded["A"].cur is not None, "backgrounded run keeps its timing alive"

    # A's progress belongs to A; B's events do not touch A.
    clock[0] = 6.0
    t._on_progress({"prompt_id": "A", "node": "s", "value": 1, "max": 4})
    assert len(t.backgrounded["A"].cur["ticks"]) == 1 and t.run.cur is None
    clock[0] = 7.0
    t._on_executing({"prompt_id": "B", "node": "s"})
    clock[0] = 8.0
    t._on_progress({"prompt_id": "B", "node": "s", "value": 1, "max": 4})
    assert len(t.backgrounded["A"].cur["ticks"]) == 1

    # Runtime observers reach backgrounded runs too; unknown prompts are ignored.
    t.observe_model_management("A", "s", 1.5, None)
    t.observe_model_management("C", "s", 1.5, None)
    assert t.backgrounded["A"].model_management.get("s") == 1.5

    # B succeeds: B is primary, so it pushes its terminal state; A (still running) is
    # promoted and its current state is pushed next.
    clock[0] = 10.0
    t._on_success({"prompt_id": "B"})
    assert any(p.get("prompt_id") == "B" and p.get("state") == "done" for p in pushes), pushes
    assert t.run is not None and t.run.prompt_id == "A", "most recent backgrounded run is promoted"
    assert pushes[-1]["prompt_id"] == "A" and pushes[-1]["state"] == "running"
    assert t.last_payload["prompt_id"] == "A"

    # A finishes as primary: recorded, pushed, nothing left.
    clock[0] = 12.0
    t._on_success({"prompt_id": "A"})
    assert t.run is None and not t.backgrounded
    recorded = {row[0]: row[1] for row in h._db.execute("SELECT prompt_id, duration FROM runs")}
    assert abs(recorded["A"] - 12.0) < 1e-9 and abs(recorded["B"] - 5.0) < 1e-9, recorded

    # A backgrounded run that errors out is dropped without recording; the primary is unaffected.
    clock[0] = 20.0
    t._on_start({"prompt_id": "D"})
    clock[0] = 21.0
    t._on_start({"prompt_id": "E"})
    assert set(t.backgrounded) == {"D"}
    h._db.execute("DELETE FROM runs")
    t.on_event("execution_error", {"prompt_id": "D"})
    assert not t.backgrounded and t.run.prompt_id == "E"
    clock[0] = 21.5
    t._on_executing({"prompt_id": "E", "node": "s"})
    clock[0] = 22.0
    t._on_success({"prompt_id": "E"})
    recorded = [row[0] for row in h._db.execute("SELECT prompt_id FROM runs")]
    assert recorded == ["E"], recorded
    t.close()

    # The background cap drops the oldest run when overlaps pile up.
    h2 = WorkflowETAHistory(d + "/h2.sqlite")
    clock[0] = 0.0
    pushes2 = []
    t2 = mk(h2, clock, pushes2)
    for i in range(18):
        clock[0] = float(i)
        t2._on_start({"prompt_id": f"r{i}"})
    assert len(t2.backgrounded) == 16 and "r0" not in t2.backgrounded and "r1" in t2.backgrounded
    assert t2.run.prompt_id == "r17"
    # Dropped runs stop matching: their events are ignored.
    t2._on_progress({"prompt_id": "r0", "node": "s", "value": 1, "max": 4})
    assert t2.run.cur is None
    t2.close()
    h.close()

print("PASS: concurrent runs background instead of discard, record silently, promote on end, capped")