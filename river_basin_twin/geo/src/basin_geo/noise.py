"""Seeded, resolution-aware random fields (spectral synthesis)."""
from __future__ import annotations

import zlib

import numpy as np


def rng_for(seed: int, purpose: str) -> np.random.Generator:
    """Independent, reproducible random stream per purpose.

    Streams are keyed by (seed, purpose) rather than drawn sequentially from one
    generator, so adding or reordering a pipeline stage never changes the
    random fields of the other stages.
    """
    return np.random.default_rng([int(seed), zlib.crc32(purpose.encode("utf-8"))])


def fractal_field(
    shape: tuple[int, int],
    cellsize: float,
    rng: np.random.Generator,
    beta: float = 3.0,
    min_wavelength: float | None = None,
    max_wavelength: float | None = None,
) -> np.ndarray:
    """Isotropic power-law noise, zero mean and unit standard deviation.

    Power spectrum P(k) ~ k^-beta (beta = 2 + 2H for fractional Brownian
    surfaces; real topography has beta ~ 2-4).  Wavelengths are in metres so
    the spectral content is independent of grid resolution; band limits use
    smooth (Gaussian / exponential) roll-offs to avoid ringing.
    """
    ny, nx = shape
    kx = np.fft.rfftfreq(nx, d=cellsize)
    ky = np.fft.fftfreq(ny, d=cellsize)
    k = np.sqrt(kx[None, :] ** 2 + ky[:, None] ** 2)
    k[0, 0] = np.inf
    amp = k ** (-beta / 2.0)
    if max_wavelength is not None:  # suppress wavelengths longer than this
        k0 = 1.0 / max_wavelength
        amp *= 1.0 - np.exp(-((k / k0) ** 2))
    if min_wavelength is not None:  # suppress wavelengths shorter than this
        k1 = 1.0 / min_wavelength
        amp *= np.exp(-((k / k1) ** 2))
    amp[0, 0] = 0.0
    spec = amp * (rng.standard_normal(amp.shape) + 1j * rng.standard_normal(amp.shape))
    field = np.fft.irfft2(spec, s=shape)
    field -= field.mean()
    sd = field.std()
    return field / sd if sd > 0 else field


def smoothstep(e0: float, e1: float, x):
    t = np.clip((np.asarray(x, dtype=np.float64) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def block_reduce(a: np.ndarray, factor: int, func=np.mean) -> np.ndarray:
    """Aggregate an array by an integer factor (shape must divide evenly)."""
    ny, nx = a.shape
    return func(func(a.reshape(ny // factor, factor, nx // factor, factor), axis=3), axis=1)
