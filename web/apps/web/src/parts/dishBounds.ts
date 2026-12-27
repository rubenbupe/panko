/**
 * Where a cut-out dish is inside its transparent margins, and the image's shape: measured once per image on a small
 * canvas and cached by URL. The recipe page's cover (DetailCutoutCover) fits the visible dish, not the whole image. The
 * clicked card's dish is measured right away (motion.ts markHero), so the page has it on its first frame.
 */
export type DishBounds = { x: number; y: number; w: number; h: number; aspect: number };

const cache = new Map<string, DishBounds>();

export function cachedDishBounds(src: string): DishBounds | null {
	return cache.get(src) ?? null;
}

/** measures a loaded image now; null if it isn't loaded */
export function measureDish(image: HTMLImageElement): DishBounds | null {
	const src = image.currentSrc || image.src;
	const hit = cache.get(src);
	if (hit) return hit;
	if (!image.complete || !image.naturalWidth) return null;
	const made = scan(image);
	cache.set(src, made);
	if (cache.size > 200) cache.delete(cache.keys().next().value!);
	return made;
}

export async function loadDishBounds(src: string): Promise<DishBounds | null> {
	const hit = cache.get(src);
	if (hit) return hit;
	try {
		const image = new Image();
		image.src = src;
		await image.decode();
		return measureDish(image);
	} catch {
		return null;
	}
}

function scan(image: HTMLImageElement): DishBounds {
	const aspect = image.naturalWidth / Math.max(1, image.naturalHeight);
	const full = { x: 0, y: 0, w: 1, h: 1, aspect };
	const side = 160;
	const scale = side / Math.max(image.naturalWidth, image.naturalHeight, 1);
	const w = Math.max(1, Math.round(image.naturalWidth * scale));
	const h = Math.max(1, Math.round(image.naturalHeight * scale));
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const g = canvas.getContext("2d", { willReadFrequently: true });
	if (!g) return full;
	let data: Uint8ClampedArray;
	try {
		g.drawImage(image, 0, 0, w, h);
		data = g.getImageData(0, 0, w, h).data;
	} catch {
		return full;
	}
	let minX = w;
	let minY = h;
	let maxX = -1;
	let maxY = -1;
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++)
			if (data[(y * w + x) * 4 + 3]! > 24) {
				if (x < minX) minX = x;
				if (x > maxX) maxX = x;
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
	if (maxX < minX || maxY < minY) return full;
	return { x: minX / w, y: minY / h, w: (maxX - minX + 1) / w, h: (maxY - minY + 1) / h, aspect };
}
