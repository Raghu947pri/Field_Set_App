from __future__ import annotations

import pytest

from fabsim.core.engine import Engine
from fabsim.core.rng import RandomStreams


def test_events_run_in_time_then_schedule_order():
    eng = Engine()
    seen = []
    eng.schedule(5, seen.append, "b")
    eng.schedule(1, seen.append, "a")
    eng.schedule(5, seen.append, "c")
    eng.run_until(10)
    assert seen == ["a", "b", "c"]
    assert eng.now == 10


def test_cancel_and_peek():
    eng = Engine()
    seen = []
    ev = eng.schedule(2, seen.append, "x")
    eng.schedule(3, seen.append, "y")
    ev.cancel()
    assert eng.peek() == 3
    eng.run_until(5)
    assert seen == ["y"]


def test_cannot_schedule_in_past():
    eng = Engine(start_time=10)
    with pytest.raises(ValueError):
        eng.schedule_at(5, print)
    with pytest.raises(ValueError):
        eng.schedule(-1, print)


def test_random_streams_independent_and_reproducible():
    a, b = RandomStreams(42), RandomStreams(42)
    assert [a.stream("x").random() for _ in range(3)] == [b.stream("x").random() for _ in range(3)]
    c = RandomStreams(42)
    c.stream("other").random()  # drawing from another stream must not shift stream "x"
    assert c.stream("x").random() == RandomStreams(42).stream("x").random()
