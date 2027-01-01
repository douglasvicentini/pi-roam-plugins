// Deterministic Fisher-Yates option shuffling keyed by check id.

function hashSeed(seed: string): number {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i += 1) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Deterministically shuffles `options` using `seed`.
 * `order[displayIdx]` is the original index of the option shown at `displayIdx`.
 */
export function shuffleOptions(
	options: readonly string[],
	seed: string,
): { readonly shuffled: readonly string[]; readonly order: readonly number[] } {
	const order = options.map((_, i) => i);
	const next = mulberry32(hashSeed(seed));
	for (let i = order.length - 1; i > 0; i -= 1) {
		const j = Math.floor(next() * (i + 1));
		const tmp = order[i];
		order[i] = order[j] as number;
		order[j] = tmp as number;
	}
	return {
		shuffled: order.map((idx) => options[idx] as string),
		order,
	};
}

/** Maps a learner's display index back to the original option index. */
export function originalIndexOf(order: readonly number[], displayIndex: number): number | undefined {
	if (!Number.isInteger(displayIndex) || displayIndex < 0 || displayIndex >= order.length) return undefined;
	return order[displayIndex];
}

/** Maps an original option index to its display index in the shuffled list. */
export function displayIndexOf(order: readonly number[], originalIndex: number): number {
	return order.indexOf(originalIndex);
}
