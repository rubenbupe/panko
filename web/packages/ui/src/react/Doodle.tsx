import { doodleSvg, type DoodleLook } from "../lib/doodle";

/** A drawn avatar for a reviewer without a photo (lib/doodle.ts). */
export function Doodle({ seed, look = "neutral", className, label }: { seed: string; look?: DoodleLook; className?: string; label?: string }) {
	return <span className="contents" dangerouslySetInnerHTML={{ __html: doodleSvg(seed, look, { className, label }) }} />;
}
