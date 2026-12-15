"""MES dispatching rules (FACTORY_PHYSICS).

* FIFO - first in queue first served
* EDD  - earliest due date
* SPT  - shortest processing time of the step
* CR   - critical ratio = (due date - now) / remaining raw process time
Hot lots (priority 1) always go first. For tools with setups (reticles, implant
beam tunes) a small look-ahead prefers a lot that matches the tool's current
setup (SIMPLIFIED setup-avoidance heuristic). Batch tools form batches of the
same recipe ("full batch first"): a full batch starts at once, a partial batch
(>= minimum size) only after its oldest lot has waited the maximum batching time,
any batch after twice that time, and hot lots start immediately.
"""

from __future__ import annotations

from typing import Any, Callable

RULES = ("FIFO", "EDD", "SPT", "CR")
SETUP_LOOKAHEAD = 12


class Dispatcher:
    def __init__(self, rule: str, remaining_rpt: Callable[[Any], float], step_time: Callable[[Any], float]) -> None:
        self.rule = rule
        self._remaining_rpt = remaining_rpt
        self._step_time = step_time

    def set_rule(self, rule: str) -> None:
        if rule not in RULES:
            raise ValueError(f"unknown dispatch rule {rule}; choose one of {RULES}")
        self.rule = rule

    def key(self, lot: Any, now: float) -> tuple[int, float]:
        rule = self.rule
        if rule == "FIFO":
            value = lot.queue_enter
        elif rule == "EDD":
            value = lot.due_time
        elif rule == "SPT":
            value = self._step_time(lot)
        else:
            value = (lot.due_time - now) / max(self._remaining_rpt(lot), 60.0)
        return (-lot.priority, value)

    def select(self, queue: list[Any], now: float, setup_family: str | None, family_of: Callable[[Any], str | None]) -> Any:
        ranked = sorted(queue, key=lambda lot: self.key(lot, now))
        best = ranked[0]
        if setup_family is not None:
            for lot in ranked[:SETUP_LOOKAHEAD]:
                if lot.priority == best.priority and family_of(lot) == setup_family:
                    return lot
        return best

    def select_batch(self, queue: list[Any], now: float, max_lots: int, min_lots: int, max_wait_s: float,
                     recipe_of: Callable[[Any], str]) -> tuple[list[Any] | None, float | None]:
        """Return (batch, None) or (None, time at which a batch becomes startable)."""
        by_recipe: dict[str, list[Any]] = {}
        for lot in queue:
            by_recipe.setdefault(recipe_of(lot), []).append(lot)
        best_batch: list[Any] | None = None
        best_rank: tuple[int, int, float] | None = None
        next_ready: float | None = None
        for lots in by_recipe.values():
            oldest = min(lot.queue_enter for lot in lots)
            hot = any(lot.priority > 0 for lot in lots)
            full = len(lots) >= max_lots
            # "full batch first" with a time limit: a partial batch (>= min_lots) only starts
            # once its oldest lot has waited max_wait_s; hot lots start immediately.
            if full or hot or (len(lots) >= min_lots and now - oldest >= max_wait_s) or now - oldest >= 2 * max_wait_s:
                ranked = sorted(lots, key=lambda lot: self.key(lot, now))
                k = self.key(ranked[0], now)
                rank = (k[0], -min(len(lots), max_lots), k[1])
                if best_rank is None or rank < best_rank:
                    best_rank = rank
                    best_batch = ranked[:max_lots]
            else:
                ready = oldest + (max_wait_s if len(lots) >= min_lots else 2 * max_wait_s)
                next_ready = ready if next_ready is None else min(next_ready, ready)
        return best_batch, (None if best_batch else next_ready)
