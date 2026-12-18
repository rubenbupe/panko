// tesseract.js's ESM build (data/ocr.ts imports it: the package's main entry is CommonJS): the whole API as its default.
declare module "tesseract.js/dist/tesseract.esm.min.js" {
	import Tesseract from "tesseract.js";
	export default Tesseract;
}
