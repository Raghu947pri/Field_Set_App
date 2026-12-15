"""Named, independently seeded random-number streams.

Each subsystem (failures, metrology noise, yield, release, ...) draws from its own
stream, so adding random draws in one subsystem does not change the sequence seen
by another - experiments stay comparable. Stream seeds are derived with CRC32
because Python's built-in ``hash`` of strings is salted per process.
"""

from __future__ import annotations

import random
import zlib


class RandomStreams:
    def __init__(self, seed: int) -> None:
        self.seed = int(seed)
        self._streams: dict[str, random.Random] = {}

    def stream(self, name: str) -> random.Random:
        rng = self._streams.get(name)
        if rng is None:
            rng = random.Random((self.seed * 1_000_003) ^ zlib.crc32(name.encode("utf-8")))
            self._streams[name] = rng
        return rng
