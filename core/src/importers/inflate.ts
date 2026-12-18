/** Pure TS Inflate (RFC 1951), fallback when there is no `DecompressionStream` (e.g. Bun 1.2). Based on tiny-inflate. */

class Tree {
  table = new Uint16Array(16);
  trans = new Uint16Array(288);
}

class Data {
  tag = 0;
  bitcount = 0;
  pos = 0;
  out: Uint8Array;
  outLen = 0;
  ltree = new Tree();
  dtree = new Tree();
  constructor(
    readonly src: Uint8Array,
    sizeHint: number,
  ) {
    this.out = new Uint8Array(Math.max(1024, sizeHint));
  }
  ensure(n: number) {
    if (this.outLen + n <= this.out.length) return;
    let cap = this.out.length * 2;
    while (cap < this.outLen + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.out.subarray(0, this.outLen));
    this.out = next;
  }
}

const sltree = new Tree();
const sdtree = new Tree();
const lengthBits = new Uint8Array(30);
const lengthBase = new Uint16Array(30);
const distBits = new Uint8Array(30);
const distBase = new Uint16Array(30);
const clcidx = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
const codeTree = new Tree();
const lengths = new Uint8Array(288 + 32);

function buildBitsBase(bits: Uint8Array, base: Uint16Array, delta: number, first: number) {
  for (let i = 0; i < delta; i++) bits[i] = 0;
  for (let i = 0; i < 30 - delta; i++) bits[i + delta] = (i / delta) | 0;
  for (let sum = first, i = 0; i < 30; i++) {
    base[i] = sum;
    sum += 1 << bits[i]!;
  }
}

function buildFixedTrees(lt: Tree, dt: Tree) {
  for (let i = 0; i < 7; i++) lt.table[i] = 0;
  lt.table[7] = 24;
  lt.table[8] = 152;
  lt.table[9] = 112;
  for (let i = 0; i < 24; i++) lt.trans[i] = 256 + i;
  for (let i = 0; i < 144; i++) lt.trans[24 + i] = i;
  for (let i = 0; i < 8; i++) lt.trans[24 + 144 + i] = 280 + i;
  for (let i = 0; i < 112; i++) lt.trans[24 + 144 + 8 + i] = 144 + i;
  for (let i = 0; i < 5; i++) dt.table[i] = 0;
  dt.table[5] = 32;
  for (let i = 0; i < 32; i++) dt.trans[i] = i;
}

const offs = new Uint16Array(16);
function buildTree(t: Tree, lens: Uint8Array, off: number, num: number) {
  for (let i = 0; i < 16; i++) t.table[i] = 0;
  for (let i = 0; i < num; i++) t.table[lens[off + i]!]!++;
  t.table[0] = 0;
  for (let sum = 0, i = 0; i < 16; i++) {
    offs[i] = sum;
    sum += t.table[i]!;
  }
  for (let i = 0; i < num; i++) if (lens[off + i]) t.trans[offs[lens[off + i]!]!++] = i;
}

function getBit(d: Data): number {
  if (!d.bitcount--) {
    d.tag = d.src[d.pos++] ?? 0;
    d.bitcount = 7;
  }
  const bit = d.tag & 1;
  d.tag >>>= 1;
  return bit;
}

function readBits(d: Data, num: number, base: number): number {
  if (!num) return base;
  while (d.bitcount < 24) {
    d.tag |= (d.src[d.pos++] ?? 0) << d.bitcount;
    d.bitcount += 8;
  }
  const val = d.tag & (0xffff >>> (16 - num));
  d.tag >>>= num;
  d.bitcount -= num;
  return val + base;
}

function decodeSym(d: Data, t: Tree): number {
  while (d.bitcount < 24) {
    d.tag |= (d.src[d.pos++] ?? 0) << d.bitcount;
    d.bitcount += 8;
  }
  let sum = 0;
  let cur = 0;
  let len = 0;
  let tag = d.tag;
  do {
    cur = 2 * cur + (tag & 1);
    tag >>>= 1;
    ++len;
    sum += t.table[len]!;
    cur -= t.table[len]!;
  } while (cur >= 0);
  d.tag = tag;
  d.bitcount -= len;
  return t.trans[sum + cur]!;
}

function decodeTrees(d: Data, lt: Tree, dt: Tree) {
  const hlit = readBits(d, 5, 257);
  const hdist = readBits(d, 5, 1);
  const hclen = readBits(d, 4, 4);
  for (let i = 0; i < 19; i++) lengths[i] = 0;
  for (let i = 0; i < hclen; i++) lengths[clcidx[i]!] = readBits(d, 3, 0);
  buildTree(codeTree, lengths, 0, 19);
  for (let num = 0; num < hlit + hdist; ) {
    const sym = decodeSym(d, codeTree);
    let length: number;
    let prev: number;
    switch (sym) {
      case 16:
        prev = lengths[num - 1]!;
        for (length = readBits(d, 2, 3); length; --length) lengths[num++] = prev;
        break;
      case 17:
        for (length = readBits(d, 3, 3); length; --length) lengths[num++] = 0;
        break;
      case 18:
        for (length = readBits(d, 7, 11); length; --length) lengths[num++] = 0;
        break;
      default:
        lengths[num++] = sym;
    }
  }
  buildTree(lt, lengths, 0, hlit);
  buildTree(dt, lengths, hlit, hdist);
}

function inflateBlock(d: Data, lt: Tree, dt: Tree) {
  for (;;) {
    let sym = decodeSym(d, lt);
    if (sym === 256) return;
    if (sym < 256) {
      d.ensure(1);
      d.out[d.outLen++] = sym;
    } else {
      sym -= 257;
      const length = readBits(d, lengthBits[sym]!, lengthBase[sym]!);
      const dist = decodeSym(d, dt);
      const offset = d.outLen - readBits(d, distBits[dist]!, distBase[dist]!);
      if (offset < 0) throw new Error("inflate: invalid distance");
      d.ensure(length);
      for (let i = offset; i < offset + length; ++i) d.out[d.outLen++] = d.out[i]!;
    }
  }
}

function uncompressedBlock(d: Data) {
  while (d.bitcount > 8) {
    d.pos--;
    d.bitcount -= 8;
  }
  const length = d.src[d.pos]! | (d.src[d.pos + 1]! << 8);
  d.pos += 4;
  d.ensure(length);
  d.out.set(d.src.subarray(d.pos, d.pos + length), d.outLen);
  d.outLen += length;
  d.pos += length;
  d.bitcount = 0;
  d.tag = 0;
}

buildFixedTrees(sltree, sdtree);
buildBitsBase(lengthBits, lengthBase, 4, 3);
buildBitsBase(distBits, distBase, 2, 1);
lengthBits[28] = 0;
lengthBase[28] = 258;

export function inflateRawSync(src: Uint8Array, sizeHint = src.length * 4): Uint8Array {
  const d = new Data(src, sizeHint);
  let bfinal: number;
  do {
    bfinal = getBit(d);
    const btype = readBits(d, 2, 0);
    if (btype === 0) uncompressedBlock(d);
    else if (btype === 1) inflateBlock(d, sltree, sdtree);
    else if (btype === 2) {
      decodeTrees(d, d.ltree, d.dtree);
      inflateBlock(d, d.ltree, d.dtree);
    } else throw new Error("inflate: invalid block type");
    if (d.pos > src.length + 4) throw new Error("inflate: truncated data");
  } while (!bfinal);
  return d.out.slice(0, d.outLen);
}
