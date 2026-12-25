// Zero-dependency 3D model loader for ASCII Knight.
// Parses .json (tools/bl_export.py format), .obj, .stl (ASCII & binary), and uncompressed .glb
// into the normalized triangle-list format that AsciiKnight.Scene.addMesh() expects.
// No DOM in this file: the page and Node tests both load it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ModelLoader = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Compute flat (per-triangle) normals or smooth (area-weighted vertex) normals for a triangle list.
   * For meshes with mostly sharp edges (e.g. STL), angle-aware smoothing gives clean creases without
   * duplicating vertices unnecessarily; here we split when adjacent faces differ by more than sharpDeg.
   */
  function computeNormals(pos, idx, sharpDeg) {
    const nv = pos.length / 3;
    const nt = idx.length / 3;
    const outN = new Float32Array(pos.length);

    // Accumulate area-weighted face normals per vertex (good baseline for indexed meshes).
    const fn = new Float32Array(nt * 3);
    for (let t = 0; t < nt; t++) {
      const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
      const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
      const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      fn[t * 3] = nx; fn[t * 3 + 1] = ny; fn[t * 3 + 2] = nz;
      outN[a] += nx; outN[a + 1] += ny; outN[a + 2] += nz;
      outN[b] += nx; outN[b + 1] += ny; outN[b + 2] += nz;
      outN[c] += nx; outN[c + 1] += ny; outN[c + 2] += nz;
    }

    if (sharpDeg === 0) {
      // Unindexed flat normals: expand triangles so each face keeps its crisp normal.
      const fp = new Float32Array(nt * 9);
      const flatN = new Float32Array(nt * 9);
      const fi = new Uint32Array(nt * 3);
      for (let t = 0; t < nt; t++) {
        let nx = fn[t * 3], ny = fn[t * 3 + 1], nz = fn[t * 3 + 2];
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        for (let k = 0; k < 3; k++) {
          const vi = idx[t * 3 + k], oi = t * 3 + k;
          fp[oi * 3] = pos[vi * 3]; fp[oi * 3 + 1] = pos[vi * 3 + 1]; fp[oi * 3 + 2] = pos[vi * 3 + 2];
          flatN[oi * 3] = nx; flatN[oi * 3 + 1] = ny; flatN[oi * 3 + 2] = nz;
          fi[oi] = oi;
        }
      }
      return { p: fp, n: flatN, i: fi };
    }

    for (let v = 0; v < nv; v++) {
      const k = v * 3;
      const l = Math.hypot(outN[k], outN[k + 1], outN[k + 2]);
      if (l > 1e-12) { outN[k] /= l; outN[k + 1] /= l; outN[k + 2] /= l; }
      else { outN[k] = 0; outN[k + 1] = 1; outN[k + 2] = 0; }
    }
    return { p: pos, n: outN, i: idx };
  }

  /**
   * Weld duplicate positions within tolerance and split normals across creases sharper than sharpDeg.
   * Great for STL files which arrive as unindexed triangle soups.
   */
  function weldWithSharpNormals(pos, idx, sharpDeg) {
    const nt = idx.length / 3;
    if (nt === 0) return { p: pos, n: new Float32Array(pos.length), i: idx };

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < pos.length; k += 3) {
      const x = pos[k], y = pos[k + 1], z = pos[k + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const size = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
    const invEps = 1 / (size * 1e-4);

    // Map quantized position -> welded vertex id
    const vmap = new Map();
    const wpos = [];
    const remap = new Uint32Array(pos.length / 3);
    for (let v = 0; v < remap.length; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      const key = Math.round(x * invEps) + ',' + Math.round(y * invEps) + ',' + Math.round(z * invEps);
      let id = vmap.get(key);
      if (id === undefined) {
        id = wpos.length / 3;
        vmap.set(key, id);
        wpos.push(x, y, z);
      }
      remap[v] = id;
    }

    const wnv = wpos.length / 3;
    const faceLists = new Array(wnv);
    for (let v = 0; v < wnv; v++) faceLists[v] = [];
    const fn = new Float32Array(nt * 3);
    const fnUnit = new Float32Array(nt * 3);
    const triW = new Uint32Array(nt * 3);

    for (let t = 0; t < nt; t++) {
      const a = remap[idx[t * 3]], b = remap[idx[t * 3 + 1]], c = remap[idx[t * 3 + 2]];
      triW[t * 3] = a; triW[t * 3 + 1] = b; triW[t * 3 + 2] = c;
      const e1x = wpos[b * 3] - wpos[a * 3], e1y = wpos[b * 3 + 1] - wpos[a * 3 + 1], e1z = wpos[b * 3 + 2] - wpos[a * 3 + 2];
      const e2x = wpos[c * 3] - wpos[a * 3], e2y = wpos[c * 3 + 1] - wpos[a * 3 + 1], e2z = wpos[c * 3 + 2] - wpos[a * 3 + 2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const l = Math.hypot(nx, ny, nz);
      fn[t * 3] = nx; fn[t * 3 + 1] = ny; fn[t * 3 + 2] = nz;
      if (l > 1e-12) { fnUnit[t * 3] = nx / l; fnUnit[t * 3 + 1] = ny / l; fnUnit[t * 3 + 2] = nz / l; }
      else { fnUnit[t * 3 + 1] = 1; }
      faceLists[a].push(t); faceLists[b].push(t); faceLists[c].push(t);
    }

    const cosThresh = Math.cos((sharpDeg === undefined ? 42 : sharpDeg) * Math.PI / 180);
    const outP = [];
    const outN = [];
    const outI = new Uint32Array(nt * 3);
    const outMap = new Map();

    for (let t = 0; t < nt; t++) {
      const fx = fnUnit[t * 3], fy = fnUnit[t * 3 + 1], fz = fnUnit[t * 3 + 2];
      for (let k = 0; k < 3; k++) {
        const wv = triW[t * 3 + k];
        const fl = faceLists[wv];
        let sx = 0, sy = 0, sz = 0;
        for (let q = 0; q < fl.length; q++) {
          const ft = fl[q];
          const dot = fx * fnUnit[ft * 3] + fy * fnUnit[ft * 3 + 1] + fz * fnUnit[ft * 3 + 2];
          if (dot >= cosThresh) {
            sx += fn[ft * 3]; sy += fn[ft * 3 + 1]; sz += fn[ft * 3 + 2];
          }
        }
        const sl = Math.hypot(sx, sy, sz);
        if (sl > 1e-12) { sx /= sl; sy /= sl; sz /= sl; }
        else { sx = fx; sy = fy; sz = fz; }
        const nkey = wv + '|' + Math.round(sx * 100) + '|' + Math.round(sy * 100) + '|' + Math.round(sz * 100);
        let oi = outMap.get(nkey);
        if (oi === undefined) {
          oi = outP.length / 3;
          outMap.set(nkey, oi);
          outP.push(wpos[wv * 3], wpos[wv * 3 + 1], wpos[wv * 3 + 2]);
          outN.push(sx, sy, sz);
        }
        outI[t * 3 + k] = oi;
      }
    }

    return {
      p: Float32Array.from(outP),
      n: Float32Array.from(outN),
      i: outI,
    };
  }

  /** Normalize a raw mesh to stand on y = 0, centered on X/Z, height = 1 (or max extent = 1 if flat). */
  function normalizeMesh(raw, opts) {
    opts = opts || {};
    let p = raw.p instanceof Float32Array ? raw.p : Float32Array.from(raw.p || []);
    let n = raw.n && raw.n.length === p.length ? (raw.n instanceof Float32Array ? raw.n : Float32Array.from(raw.n)) : null;
    const idx = raw.i instanceof Uint32Array ? raw.i : Uint32Array.from(raw.i || []);

    if (p.length < 9 || idx.length < 3) {
      throw new Error('Model contains no valid triangles.');
    }

    // Remove out-of-range triangles safely
    const nv = p.length / 3;
    let bad = 0;
    for (let k = 0; k < idx.length; k += 3) {
      if (idx[k] >= nv || idx[k + 1] >= nv || idx[k + 2] >= nv) bad++;
    }
    let validI = idx;
    if (bad > 0) {
      const kept = [];
      for (let k = 0; k < idx.length; k += 3) {
        const a = idx[k], b = idx[k + 1], c = idx[k + 2];
        if (a < nv && b < nv && c < nv) kept.push(a, b, c);
      }
      validI = Uint32Array.from(kept);
      if (validI.length < 3) throw new Error('Model contains no valid triangle indices.');
    }

    // Compute normals if absent or all zero
    let hasNormals = !!n;
    if (hasNormals) {
      let nonzero = false;
      for (let k = 0; k < Math.min(n.length, 300); k++) {
        if (Math.abs(n[k]) > 1e-6) { nonzero = true; break; }
      }
      hasNormals = nonzero;
    }
    if (!hasNormals) {
      // Avoid welding away distinct UVs or vertex colors when color/texture data is present
      const preserveVerts = !!(raw.uv || raw.vcol);
      const built = !preserveVerts && raw.weldNormals && validI.length / 3 <= 120000
        ? weldWithSharpNormals(p, validI, 42)
        : computeNormals(p, validI, !preserveVerts && raw.flatNormals ? 0 : 42);
      p = built.p;
      n = built.n;
      validI = built.i;
    }

    // Optional Z-up -> Y-up conversion before centering/scaling (handy for STL / Blender OBJ)
    const np = new Float32Array(p.length);
    const nn = new Float32Array(n.length);
    const zUp = !!opts.zUp;
    for (let k = 0; k < p.length; k += 3) {
      let x = p[k], y = p[k + 1], z = p[k + 2];
      let nx = n[k], ny = n[k + 1], nz = n[k + 2];
      if (!isFinite(x) || !isFinite(y) || !isFinite(z)) { x = 0; y = 0; z = 0; }
      if (!isFinite(nx) || !isFinite(ny) || !isFinite(nz)) { nx = 0; ny = 1; nz = 0; }
      if (zUp) {
        np[k] = x; np[k + 1] = z; np[k + 2] = -y;
        nn[k] = nx; nn[k + 1] = nz; nn[k + 2] = -ny;
      } else {
        np[k] = x; np[k + 1] = y; np[k + 2] = z;
        nn[k] = nx; nn[k + 1] = ny; nn[k + 2] = nz;
      }
    }

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < np.length; k += 3) {
      const x = np[k], y = np[k + 1], z = np[k + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }

    const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
    const maxDim = Math.max(dx, dy, dz);
    if (!(maxDim > 0) || !isFinite(maxDim)) {
      throw new Error('Model has zero size.');
    }
    // Scale height to 1.0 like bl_export.py, unless the model is super flat (then cap by maxDim)
    const scale = dy > maxDim * 0.15 ? 1 / dy : 1 / maxDim;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;

    for (let k = 0; k < np.length; k += 3) {
      np[k] = (np[k] - cx) * scale;
      np[k + 1] = (np[k + 1] - minY) * scale;
      np[k + 2] = (np[k + 2] - cz) * scale;
      const l = Math.hypot(nn[k], nn[k + 1], nn[k + 2]);
      if (l > 1e-8) { nn[k] /= l; nn[k + 1] /= l; nn[k + 2] /= l; }
      else { nn[k] = 0; nn[k + 1] = 1; nn[k + 2] = 0; }
    }

    const bbox = [
      [(minX - cx) * scale, 0, (minZ - cz) * scale],
      [(maxX - cx) * scale, dy * scale, (maxZ - cz) * scale],
    ];

    const hasUV = !!(raw.uv && raw.uv.length === (p.length / 3) * 2);
    const hasVCol = !!(raw.vcol && raw.vcol.length === p.length);
    const hasMat = !!(raw.mats && raw.mats.length > 0 && raw.matIdx && raw.matIdx.length === validI.length / 3);
    const hasTex = !!(raw.textures && raw.textures.length > 0 && hasUV && hasMat &&
      raw.mats.some((m) => (m.baseTex >= 0 && raw.textures[m.baseTex]) || (m.emisTex >= 0 && raw.textures[m.emisTex])));
    const hasColor = hasVCol || hasTex || hasMat;

    return {
      p: np,
      n: nn,
      i: validI,
      c: raw.c && raw.c.length === validI.length / 3 ? raw.c : undefined,
      comps: raw.comps || [{ tris: validI.length / 3, lo: bbox[0], hi: bbox[1] }],
      bbox,
      tris: validI.length / 3,
      verts: np.length / 3,
      uv: hasUV ? raw.uv : null,
      vcol: hasVCol ? raw.vcol : null,
      matIdx: hasMat ? raw.matIdx : null,
      mats: hasMat ? raw.mats : null,
      textures: raw.textures || null,
      hasColor,
      hasTex,
    };
  }

  function linearToSrgb(c) {
    c = c < 0 ? 0 : c > 1 ? 1 : c;
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }

  /** Parse a JSON file exported by tools/bl_export.py (or minimal {p, i}). */
  function parseJSON(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Invalid JSON: ' + e.message); }
    if (!data || !Array.isArray(data.p) || !Array.isArray(data.i)) {
      throw new Error('JSON mesh must contain "p" (positions) and "i" (indices) arrays.');
    }
    return {
      p: data.p,
      n: Array.isArray(data.n) && data.n.length === data.p.length ? data.n : null,
      i: data.i,
      c: Array.isArray(data.c) ? data.c : undefined,
      comps: Array.isArray(data.comps) ? data.comps : undefined,
    };
  }

  /** Parse Wavefront OBJ text (v [x y z [r g b]], vn, f with quads/n-gons & negative indices). */
  function parseOBJ(text) {
    const rawV = [];
    const rawVC = [];
    const rawVN = [];
    const outP = [];
    const outC = [];
    const outN = [];
    const outI = [];
    const vmap = new Map();
    let sawNormals = false;
    let sawVCol = false;

    const resolveIndex = (s, count) => {
      const idx = parseInt(s, 10);
      if (!idx || !isFinite(idx)) return -1;
      return idx > 0 ? idx - 1 : count + idx;
    };

    const addCorner = (tok) => {
      const cached = vmap.get(tok);
      if (cached !== undefined) return cached;
      const parts = tok.split('/');
      const vi = resolveIndex(parts[0], rawV.length / 3);
      if (vi < 0 || vi * 3 + 2 >= rawV.length) return -1;
      let ni = -1;
      if (parts.length >= 3 && parts[2].length > 0) {
        ni = resolveIndex(parts[2], rawVN.length / 3);
        if (ni < 0 || ni * 3 + 2 >= rawVN.length) ni = -1;
      }
      const id = outP.length / 3;
      outP.push(rawV[vi * 3], rawV[vi * 3 + 1], rawV[vi * 3 + 2]);
      outC.push(rawVC[vi * 3], rawVC[vi * 3 + 1], rawVC[vi * 3 + 2]);
      if (ni >= 0) {
        sawNormals = true;
        outN.push(rawVN[ni * 3], rawVN[ni * 3 + 1], rawVN[ni * 3 + 2]);
      } else {
        outN.push(0, 0, 0);
      }
      vmap.set(tok, id);
      return id;
    };

    const lines = text.split(/\r?\n/);
    for (let li = 0; li < lines.length; li++) {
      let line = lines[li].trim();
      if (!line || line[0] === '#') continue;
      const parts = line.split(/\s+/);
      const tag = parts[0];
      if (tag === 'v' && parts.length >= 4) {
        rawV.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
        if (parts.length >= 7) {
          let r = parseFloat(parts[4]), g = parseFloat(parts[5]), b = parseFloat(parts[6]);
          if (r > 1 || g > 1 || b > 1) { r /= 255; g /= 255; b /= 255; }
          if (isFinite(r) && isFinite(g) && isFinite(b)) {
            sawVCol = true;
            rawVC.push(Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b)));
          } else {
            rawVC.push(1, 1, 1);
          }
        } else {
          rawVC.push(1, 1, 1);
        }
      } else if (tag === 'vn' && parts.length >= 4) {
        rawVN.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
      } else if (tag === 'f' && parts.length >= 4) {
        const face = [];
        for (let k = 1; k < parts.length; k++) {
          const id = addCorner(parts[k]);
          if (id >= 0) face.push(id);
        }
        // Fan triangulation for triangles, quads, and convex n-gons
        for (let k = 1; k < face.length - 1; k++) {
          outI.push(face[0], face[k], face[k + 1]);
        }
      }
    }

    if (outI.length < 3) {
      throw new Error('OBJ file contains no faces.');
    }
    return {
      p: Float32Array.from(outP),
      n: sawNormals ? Float32Array.from(outN) : null,
      i: Uint32Array.from(outI),
      vcol: sawVCol ? Float32Array.from(outC) : null,
      weldNormals: !sawNormals,
    };
  }

  /** Detect whether an ArrayBuffer is a binary STL file or ASCII STL text. */
  function isBinarySTL(buffer) {
    if (buffer.byteLength < 84) return false;
    const view = new DataView(buffer);
    const triCount = view.getUint32(80, true);
    if (84 + triCount * 50 === buffer.byteLength) return true;
    // Otherwise check whether the header begins with "solid" and contains "facet"
    const headLen = Math.min(256, buffer.byteLength);
    let head = '';
    const bytes = new Uint8Array(buffer, 0, headLen);
    for (let k = 0; k < headLen; k++) head += String.fromCharCode(bytes[k]);
    return !(head.trimStart().startsWith('solid') && head.indexOf('facet') >= 0);
  }

  /** Parse binary or ASCII STL from an ArrayBuffer. */
  function parseSTL(buffer) {
    if (isBinarySTL(buffer)) {
      const view = new DataView(buffer);
      const triCount = view.getUint32(80, true);
      if (84 + triCount * 50 > buffer.byteLength) {
        throw new Error('Truncated binary STL file.');
      }
      const p = new Float32Array(triCount * 9);
      const idx = new Uint32Array(triCount * 3);
      for (let t = 0; t < triCount; t++) {
        const off = 84 + t * 50 + 12; // skip facet normal, compute clean welded/sharp normals
        const base = t * 9;
        for (let k = 0; k < 9; k++) p[base + k] = view.getFloat32(off + k * 4, true);
        idx[t * 3] = t * 3; idx[t * 3 + 1] = t * 3 + 1; idx[t * 3 + 2] = t * 3 + 2;
      }
      return { p, n: null, i: idx, weldNormals: true };
    }

    const text = new TextDecoder().decode(buffer);
    const p = [];
    const re = /vertex\s+([+\-]?\d*\.?\d+(?:[eE][+\-]?\d+)?)\s+([+\-]?\d*\.?\d+(?:[eE][+\-]?\d+)?)\s+([+\-]?\d*\.?\d+(?:[eE][+\-]?\d+)?)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      p.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    }
    const nt = Math.floor(p.length / 9);
    if (nt === 0) throw new Error('STL file contains no triangles.');
    const fp = Float32Array.from(p.slice(0, nt * 9));
    const idx = new Uint32Array(nt * 3);
    for (let k = 0; k < idx.length; k++) idx[k] = k;
    return { p: fp, n: null, i: idx, weldNormals: true };
  }

  // ---- Minimal 4x4 column-major matrix helpers for GLB node transforms
  function mat4Identity() {
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }

  function mat4Mul(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return o;
  }

  function mat4FromTRS(t, r, s) {
    const x = r[0], y = r[1], z = r[2], w = r[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    const sx = s[0], sy = s[1], sz = s[2];
    return [
      (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
      (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
      (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
      t[0], t[1], t[2], 1,
    ];
  }

  function readAccessor(gltf, bin, accessorIndex) {
    const acc = gltf.accessors[accessorIndex];
    if (!acc) throw new Error('Invalid GLB accessor.');
    const bv = gltf.bufferViews[acc.bufferView];
    if (!bv) throw new Error('Unsupported GLB sparse/external bufferView.');
    const typeCounts = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
    const comps = typeCounts[acc.type];
    if (!comps) throw new Error('Unsupported GLB accessor type: ' + acc.type);

    const compBytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[acc.componentType];
    if (!compBytes) throw new Error('Unsupported GLB componentType: ' + acc.componentType);

    const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || comps * compBytes;
    const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    const normalized = !!acc.normalized;
    const isInt = !normalized && (acc.componentType === 5125 || acc.componentType === 5123 || acc.componentType === 5121);
    const out = isInt ? new Uint32Array(acc.count * comps) : new Float32Array(acc.count * comps);

    for (let i = 0; i < acc.count; i++) {
      const base = byteOffset + i * stride;
      for (let c = 0; c < comps; c++) {
        const off = base + c * compBytes;
        let v;
        switch (acc.componentType) {
          case 5126: v = view.getFloat32(off, true); break;
          case 5125: v = view.getUint32(off, true); break;
          case 5123: v = view.getUint16(off, true); if (normalized) v /= 65535; break;
          case 5122: v = view.getInt16(off, true); if (normalized) v = Math.max(-1, v / 32767); break;
          case 5121: v = view.getUint8(off); if (normalized) v /= 255; break;
          case 5120: v = view.getInt8(off); if (normalized) v = Math.max(-1, v / 127); break;
        }
        out[i * comps + c] = v;
      }
    }
    return { data: out, count: acc.count, comps };
  }

  /** Parse an uncompressed binary glTF (.glb) ArrayBuffer, preserving materials, UVs, vertex colors & embedded images. */
  function parseGLB(buffer) {
    if (buffer.byteLength < 20) throw new Error('File is too small to be a valid GLB.');
    const view = new DataView(buffer);
    const magic = view.getUint32(0, true);
    if (magic !== 0x46546C67) throw new Error('Invalid GLB header magic.');
    const version = view.getUint32(4, true);
    if (version !== 2) throw new Error('Only glTF 2.0 (.glb) is supported.');

    let offset = 12;
    let gltf = null;
    let bin = null;
    while (offset + 8 <= buffer.byteLength) {
      const chunkLen = view.getUint32(offset, true);
      const chunkType = view.getUint32(offset + 4, true);
      offset += 8;
      if (chunkType === 0x4E4F534A) { // JSON
        const jsonBytes = new Uint8Array(buffer, offset, chunkLen);
        gltf = JSON.parse(new TextDecoder().decode(jsonBytes));
      } else if (chunkType === 0x004E4942) { // BIN
        bin = new Uint8Array(buffer, offset, chunkLen);
      }
      offset += chunkLen;
    }

    if (!gltf) throw new Error('GLB is missing its JSON chunk.');
    if (!bin) throw new Error('GLB has no embedded binary geometry (external buffers are not supported).');

    const reqExt = gltf.extensionsRequired || [];
    if (reqExt.includes('KHR_draco_mesh_compression')) {
      throw new Error('This GLB uses Draco compression. Re-export without Draco (or as OBJ/STL) or run tools/bl_export.py.');
    }
    if (reqExt.includes('EXT_meshopt_compression')) {
      throw new Error('This GLB uses meshopt compression. Re-export uncompressed (or as OBJ/STL).');
    }

    // Collect embedded texture descriptors (decoded asynchronously in browser via decodeTextures())
    const rawImages = [];
    const gltfTextures = gltf.textures || [];
    const gltfImages = gltf.images || [];
    const gltfSamplers = gltf.samplers || [];
    const texInfoCache = new Map();
    const registerTexture = (texIdx) => {
      if (texIdx === undefined || texIdx === null || !gltfTextures[texIdx]) return -1;
      if (texInfoCache.has(texIdx)) return texInfoCache.get(texIdx);
      const tdef = gltfTextures[texIdx];
      const img = gltfImages[tdef.source];
      if (!img) return -1;
      const samp = tdef.sampler !== undefined ? gltfSamplers[tdef.sampler] : null;
      const wrapS = samp && samp.wrapS ? samp.wrapS : 10497;
      const wrapT = samp && samp.wrapT ? samp.wrapT : 10497;
      let desc = null;
      if (img.bufferView !== undefined && gltf.bufferViews && gltf.bufferViews[img.bufferView]) {
        const bv = gltf.bufferViews[img.bufferView];
        const start = bv.byteOffset || 0;
        const bytes = bin.slice(start, start + bv.byteLength);
        desc = { bytes, mimeType: img.mimeType || 'image/png', wrapS, wrapT };
      } else if (typeof img.uri === 'string' && img.uri.startsWith('data:')) {
        desc = { uri: img.uri, wrapS, wrapT };
      }
      if (!desc) return -1;
      const idx = rawImages.length;
      rawImages.push(desc);
      texInfoCache.set(texIdx, idx);
      return idx;
    };

    const mats = [];
    const matMap = new Map();
    const getMat = (gltfMatIdx) => {
      const key = gltfMatIdx === undefined ? -1 : gltfMatIdx;
      if (matMap.has(key)) return mats[matMap.get(key)];
      const mdef = gltfMatIdx !== undefined && gltf.materials ? gltf.materials[gltfMatIdx] : null;
      const pbr = (mdef && mdef.pbrMetallicRoughness) || {};
      const bcf = pbr.baseColorFactor || [1, 1, 1, 1];
      const ef = (mdef && mdef.emissiveFactor) || [0, 0, 0];
      const baseTexInfo = pbr.baseColorTexture || null;
      const emisTexInfo = (mdef && mdef.emissiveTexture) || null;
      const baseTex = baseTexInfo ? registerTexture(baseTexInfo.index) : -1;
      const emisTex = emisTexInfo ? registerTexture(emisTexInfo.index) : -1;
      const mat = {
        index: mats.length,
        baseColor: [linearToSrgb(bcf[0]), linearToSrgb(bcf[1]), linearToSrgb(bcf[2])],
        baseTex,
        baseTexCoord: (baseTexInfo && baseTexInfo.texCoord) || 0,
        emisColor: [linearToSrgb(ef[0]), linearToSrgb(ef[1]), linearToSrgb(ef[2])],
        emisTex,
        emisTexCoord: (emisTexInfo && emisTexInfo.texCoord) || 0,
        isCustom: !!(mdef && (pbr.baseColorFactor || baseTex >= 0 || emisTex >= 0 || mdef.emissiveFactor)),
      };
      matMap.set(key, mat.index);
      mats.push(mat);
      return mat;
    };

    const outP = [];
    const outN = [];
    const outUV = [];
    const outC = [];
    const outI = [];
    const outMatIdx = [];
    let anyMissingNormals = false;
    let anyUV = false;
    let anyColor = false;

    const addPrimitive = (prim, world) => {
      if (!prim.attributes || prim.attributes.POSITION === undefined) return;
      const mode = prim.mode === undefined ? 4 : prim.mode;
      if (mode !== 4 && mode !== 5 && mode !== 6) return; // triangles, strip, fan only
      const posAcc = readAccessor(gltf, bin, prim.attributes.POSITION);
      const hasN = prim.attributes.NORMAL !== undefined;
      const normAcc = hasN ? readAccessor(gltf, bin, prim.attributes.NORMAL) : null;
      if (!hasN) anyMissingNormals = true;

      const mat = getMat(prim.material);
      if (mat.isCustom) anyColor = true;
      const uvAttrName = 'TEXCOORD_' + (mat.baseTex >= 0 ? mat.baseTexCoord : mat.emisTex >= 0 ? mat.emisTexCoord : 0);
      const uvAccIdx = prim.attributes[uvAttrName] !== undefined ? prim.attributes[uvAttrName] : prim.attributes.TEXCOORD_0;
      const uvAcc = uvAccIdx !== undefined ? readAccessor(gltf, bin, uvAccIdx) : null;
      if (uvAcc) anyUV = true;
      const colAcc = prim.attributes.COLOR_0 !== undefined ? readAccessor(gltf, bin, prim.attributes.COLOR_0) : null;
      if (colAcc) anyColor = true;

      const baseV = outP.length / 3;
      // Upper-left 3x3 for transforming normals (approx. inverse-transpose via cofactor/adjugate)
      const m0 = world[0], m1 = world[1], m2 = world[2];
      const m4 = world[4], m5 = world[5], m6 = world[6];
      const m8 = world[8], m9 = world[9], m10 = world[10];
      const c00 = m5 * m10 - m6 * m9, c01 = m6 * m8 - m4 * m10, c02 = m4 * m9 - m5 * m8;
      const c10 = m9 * m2 - m10 * m1, c11 = m10 * m0 - m8 * m2, c12 = m8 * m1 - m9 * m0;
      const c20 = m1 * m6 - m2 * m5, c21 = m2 * m4 - m0 * m6, c22 = m0 * m5 - m1 * m4;

      const pd = posAcc.data;
      const nd = normAcc ? normAcc.data : null;
      const ud = uvAcc ? uvAcc.data : null;
      const cd = colAcc ? colAcc.data : null;
      const cComps = colAcc ? colAcc.comps : 0;
      for (let k = 0; k < posAcc.count; k++) {
        const x = pd[k * 3], y = pd[k * 3 + 1], z = pd[k * 3 + 2];
        outP.push(
          world[0] * x + world[4] * y + world[8] * z + world[12],
          world[1] * x + world[5] * y + world[9] * z + world[13],
          world[2] * x + world[6] * y + world[10] * z + world[14]
        );
        if (nd) {
          const nx = nd[k * 3], ny = nd[k * 3 + 1], nz = nd[k * 3 + 2];
          let tx = c00 * nx + c10 * ny + c20 * nz;
          let ty = c01 * nx + c11 * ny + c21 * nz;
          let tz = c02 * nx + c12 * ny + c22 * nz;
          const l = Math.hypot(tx, ty, tz) || 1;
          outN.push(tx / l, ty / l, tz / l);
        } else {
          outN.push(0, 0, 0);
        }
        if (ud) {
          outUV.push(ud[k * 2], ud[k * 2 + 1]);
        } else {
          outUV.push(0, 0);
        }
        if (cd) {
          outC.push(
            linearToSrgb(cd[k * cComps]),
            linearToSrgb(cd[k * cComps + 1]),
            linearToSrgb(cd[k * cComps + 2])
          );
        } else {
          outC.push(1, 1, 1);
        }
      }

      let rawIdx;
      if (prim.indices !== undefined) {
        rawIdx = readAccessor(gltf, bin, prim.indices).data;
      } else {
        rawIdx = new Uint32Array(posAcc.count);
        for (let k = 0; k < posAcc.count; k++) rawIdx[k] = k;
      }

      const pushTri = (a, b, c) => {
        outI.push(baseV + a, baseV + b, baseV + c);
        outMatIdx.push(mat.index);
      };
      if (mode === 4) {
        for (let k = 0; k + 2 < rawIdx.length; k += 3) pushTri(rawIdx[k], rawIdx[k + 1], rawIdx[k + 2]);
      } else if (mode === 5) { // TRIANGLE_STRIP
        for (let k = 0; k + 2 < rawIdx.length; k++) {
          if ((k & 1) === 0) pushTri(rawIdx[k], rawIdx[k + 1], rawIdx[k + 2]);
          else pushTri(rawIdx[k + 1], rawIdx[k], rawIdx[k + 2]);
        }
      } else if (mode === 6) { // TRIANGLE_FAN
        for (let k = 1; k + 1 < rawIdx.length; k++) pushTri(rawIdx[0], rawIdx[k], rawIdx[k + 1]);
      }
    };

    const visitNode = (nodeIdx, parentMat) => {
      const node = gltf.nodes[nodeIdx];
      if (!node) return;
      let local = mat4Identity();
      if (node.matrix) {
        local = node.matrix;
      } else if (node.translation || node.rotation || node.scale) {
        local = mat4FromTRS(
          node.translation || [0, 0, 0],
          node.rotation || [0, 0, 0, 1],
          node.scale || [1, 1, 1]
        );
      }
      const world = mat4Mul(parentMat, local);
      if (node.mesh !== undefined && gltf.meshes && gltf.meshes[node.mesh]) {
        const prims = gltf.meshes[node.mesh].primitives || [];
        for (let p = 0; p < prims.length; p++) addPrimitive(prims[p], world);
      }
      if (node.children) {
        for (let c = 0; c < node.children.length; c++) visitNode(node.children[c], world);
      }
    };

    if (gltf.scenes && gltf.scenes.length > 0 && gltf.nodes && gltf.nodes.length > 0) {
      const scIdx = gltf.scene !== undefined ? gltf.scene : 0;
      const sc = gltf.scenes[scIdx] || gltf.scenes[0];
      const roots = sc.nodes || [];
      for (let r = 0; r < roots.length; r++) visitNode(roots[r], mat4Identity());
    } else if (gltf.meshes) {
      for (let m = 0; m < gltf.meshes.length; m++) {
        const prims = gltf.meshes[m].primitives || [];
        for (let p = 0; p < prims.length; p++) addPrimitive(prims[p], mat4Identity());
      }
    }

    if (outI.length < 3) throw new Error('GLB file contains no triangle meshes.');
    return {
      p: Float32Array.from(outP),
      n: anyMissingNormals ? null : Float32Array.from(outN),
      i: Uint32Array.from(outI),
      uv: anyUV ? Float32Array.from(outUV) : null,
      vcol: anyColor ? Float32Array.from(outC) : null,
      mats: anyColor ? mats : null,
      matIdx: anyColor ? Uint16Array.from(outMatIdx) : null,
      rawImages: rawImages.length > 0 ? rawImages : null,
      textures: null,
      weldNormals: false,
    };
  }

  /**
   * Decode embedded GLB images in the browser into compact RGBA pixel buffers (max 512px side)
   * so the CPU rasterizer can sample them cheaply every frame.
   */
  async function decodeTextures(raw) {
    if (!raw || !raw.rawImages || !raw.rawImages.length) return;
    if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
    const MAX_DIM = 512;
    const textures = [];
    for (let i = 0; i < raw.rawImages.length; i++) {
      const desc = raw.rawImages[i];
      let url = null;
      let revoke = false;
      try {
        if (desc.uri) {
          url = desc.uri;
        } else {
          url = URL.createObjectURL(new Blob([desc.bytes], { type: desc.mimeType || 'image/png' }));
          revoke = true;
        }
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image decode failed'));
          el.src = url;
        });
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w <= 0 || h <= 0) { textures.push(null); continue; }
        const scale = Math.min(1, MAX_DIM / Math.max(w, h));
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        textures.push({ width: w, height: h, data, wrapS: desc.wrapS || 10497, wrapT: desc.wrapT || 10497 });
      } catch (e) {
        textures.push(null);
      } finally {
        if (revoke && url) URL.revokeObjectURL(url);
      }
    }
    raw.textures = textures;
  }

  /**
   * Dispatch parsing based on file extension (falling back to content inspection).
   * Returns raw parsed data (pass through normalizeMesh() to get final scene mesh).
   */
  function parseRaw(filename, buffer) {
    const ext = (filename || '').toLowerCase().split('.').pop();
    if (ext === 'glb') return parseGLB(buffer);
    if (ext === 'stl') return parseSTL(buffer);
    if (ext === 'obj') return parseOBJ(new TextDecoder().decode(buffer));
    if (ext === 'json') return parseJSON(new TextDecoder().decode(buffer));
    if (ext === 'gltf') {
      throw new Error('Separate .gltf files with external buffers are not supported. Export as single-file .glb, .obj, or .stl.');
    }
    if (ext === 'fbx') {
      throw new Error('FBX cannot be parsed directly in the browser. Export as .glb, .obj, or .stl (or convert via tools/bl_export.py).');
    }

    // Fallback: sniff magic bytes
    if (buffer.byteLength >= 4 && new DataView(buffer).getUint32(0, true) === 0x46546C67) {
      return parseGLB(buffer);
    }
    const text = new TextDecoder().decode(buffer).trimStart();
    if (text.startsWith('{')) return parseJSON(text);
    if (text.startsWith('solid')) return parseSTL(buffer);
    throw new Error('Unsupported file type ".' + ext + '". Use .glb, .obj, .stl, or .json.');
  }

  function loadModel(filename, buffer, opts) {
    const raw = parseRaw(filename, buffer);
    return { raw, mesh: normalizeMesh(raw, opts) };
  }

  return {
    loadModel,
    parseRaw,
    normalizeMesh,
    decodeTextures,
    parseJSON,
    parseOBJ,
    parseSTL,
    parseGLB,
    isBinarySTL,
  };
});
