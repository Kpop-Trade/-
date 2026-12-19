(function (root) {
  const cameraConfig = root.GUIDE_CAMERA_CONFIG && typeof root.GUIDE_CAMERA_CONFIG === "object"
    ? root.GUIDE_CAMERA_CONFIG
    : {};
  cameraConfig.useSmartCardScanner = cameraConfig.useSmartCardScanner === true;
  root.GUIDE_CAMERA_CONFIG = cameraConfig;

  const OUT_W = 550;
  const OUT_H = 850;
  const TARGET_ASPECT = 85 / 55;
  const ASPECT_TOLERANCE = 0.18;
  const RECENT_KEY = "mybias-recent-scans-v1";
  const DETECT_WIDTH = 320;
  let lastQuality = 0;

  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function cross2(ax, ay, bx, by) {
    return ax * by - ay * bx;
  }

  function orderQuad(pts) {
    const cx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
    const cy = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;
    const sorted = pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    let start = 0;
    let best = Infinity;
    for (let i = 0; i < sorted.length; i++) {
      const score = sorted[i].x + sorted[i].y;
      if (score < best) {
        best = score;
        start = i;
      }
    }
    const ordered = [];
    for (let i = 0; i < 4; i++) ordered.push(sorted[(start + i) % 4]);
    const clockwise = cross2(ordered[1].x - ordered[0].x, ordered[1].y - ordered[0].y, ordered[2].x - ordered[1].x, ordered[2].y - ordered[1].y);
    if (clockwise < 0) return [ordered[0], ordered[3], ordered[2], ordered[1]];
    return ordered;
  }

  function isConvex(pts) {
    let sign = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const c = pts[(i + 2) % pts.length];
      const cross = cross2(b.x - a.x, b.y - a.y, c.x - b.x, c.y - b.y);
      if (Math.abs(cross) < 0.5) return false;
      const next = Math.sign(cross);
      if (sign && next !== sign) return false;
      sign = next;
    }
    return true;
  }

  function interiorAngles(pts) {
    const angles = [];
    for (let i = 0; i < 4; i++) {
      const prev = pts[(i + 3) % 4];
      const cur = pts[i];
      const next = pts[(i + 1) % 4];
      const v1x = prev.x - cur.x;
      const v1y = prev.y - cur.y;
      const v2x = next.x - cur.x;
      const v2y = next.y - cur.y;
      const mag = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
      if (!mag) return null;
      const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / mag));
      angles.push(Math.acos(cos) * 180 / Math.PI);
    }
    return angles;
  }

  function shoelace(pts) {
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum) / 2;
  }

  function lineIntersect(a, b, c, d) {
    const den = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
    if (Math.abs(den) < 1e-6) return null;
    const t = ((a.x - c.x) * (c.y - d.y) - (a.y - c.y) * (c.x - d.x)) / den;
    return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  }

  function cross3(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x
    };
  }

  function leastSquares2(a, b, c) {
    const ata00 = a.x * a.x + a.y * a.y + a.z * a.z;
    const ata01 = a.x * b.x + a.y * b.y + a.z * b.z;
    const ata11 = b.x * b.x + b.y * b.y + b.z * b.z;
    const atc0 = a.x * c.x + a.y * c.y + a.z * c.z;
    const atc1 = b.x * c.x + b.y * c.y + b.z * c.z;
    const det = ata00 * ata11 - ata01 * ata01;
    if (Math.abs(det) < 1e-8) return null;
    return [(ata11 * atc0 - ata01 * atc1) / det, (ata00 * atc1 - ata01 * atc0) / det];
  }

  function recoveredAspect(pts, imgW, imgH) {
    const cx = imgW / 2;
    const cy = imgH / 2;
    const centered = pts.map((p) => ({ x: p.x - cx, y: p.y - cy }));
    const vpW = lineIntersect(centered[0], centered[1], centered[3], centered[2]);
    const vpH = lineIntersect(centered[0], centered[3], centered[1], centered[2]);
    if (!vpW || !vpH) return null;
    const f2 = -(vpW.x * vpH.x + vpW.y * vpH.y);
    const diag = Math.hypot(imgW, imgH);
    if (!(f2 > diag * diag * 0.04)) return null;
    const f = Math.sqrt(f2);
    if (f < diag * 0.25 || f > diag * 4) return null;
    function ray(p) {
      const x = p.x;
      const y = p.y;
      const z = f;
      const n = Math.hypot(x, y, z) || 1;
      return { x: x / n, y: y / n, z: z / n };
    }
    const r = centered.map(ray);
    const scales = leastSquares2(cross3(r[1], r[2]), cross3(r[3], r[2]), cross3(r[0], r[2]));
    if (!scales) return null;
    const s1 = scales[0];
    const s3 = scales[1];
    if (!(s1 > 0.02 && s3 > 0.02 && s1 < 40 && s3 < 40)) return null;
    const width = Math.hypot(s1 * r[1].x - r[0].x, s1 * r[1].y - r[0].y, s1 * r[1].z - r[0].z);
    const height = Math.hypot(s3 * r[3].x - r[0].x, s3 * r[3].y - r[0].y, s3 * r[3].z - r[0].z);
    if (!(width > 0 && height > 0)) return null;
    return height / width;
  }

  function sideAspect(pts) {
    const width = (dist(pts[0], pts[1]) + dist(pts[3], pts[2])) / 2;
    const height = (dist(pts[0], pts[3]) + dist(pts[1], pts[2])) / 2;
    if (!(width > 0 && height > 0)) return null;
    return height / width;
  }

  function aspectOk(ratio) {
    if (!(ratio > 0) || !isFinite(ratio)) return false;
    const portrait = ratio >= 1 ? ratio : 1 / ratio;
    return portrait >= 1.45 && portrait <= 1.65;
  }

  function oppositeSidesOk(pts) {
    const top = dist(pts[0], pts[1]);
    const bottom = dist(pts[3], pts[2]);
    const left = dist(pts[0], pts[3]);
    const right = dist(pts[1], pts[2]);
    if (!(top > 1 && bottom > 1 && left > 1 && right > 1)) return false;
    return Math.max(top, bottom) / Math.min(top, bottom) <= 1.75
      && Math.max(left, right) / Math.min(left, right) <= 1.75;
  }

  function sampleGray(gray, w, h, x, y) {
    const ix = Math.max(0, Math.min(w - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(h - 1, Math.round(y)));
    return gray[iy * w + ix];
  }

  function edgeContrast(gray, w, h, pts) {
    const cx = pts.reduce((sum, p) => sum + p.x, 0) / 4;
    const cy = pts.reduce((sum, p) => sum + p.y, 0) / 4;
    let total = 0;
    let count = 0;
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      let nx = -dy / len;
      let ny = dx / len;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      if ((mx - cx) * nx + (my - cy) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      for (let t = 0.2; t <= 0.8; t += 0.2) {
        const x = a.x + dx * t;
        const y = a.y + dy * t;
        total += Math.abs(sampleGray(gray, w, h, x - nx * 3, y - ny * 3) - sampleGray(gray, w, h, x + nx * 4, y + ny * 4));
        count++;
      }
    }
    return count ? total / count : 0;
  }

  function quadAccepted(pts, gray, w, h) {
    if (!pts || pts.length !== 4) return false;
    const ordered = orderQuad(pts);
    if (!isConvex(ordered)) return false;
    const angles = interiorAngles(ordered);
    if (!angles || angles.some((angle) => angle < 55 || angle > 125)) return false;
    const areaRatio = shoelace(ordered) / (w * h);
    if (areaRatio < 0.04 || areaRatio > 0.7) return false;
    if (!oppositeSidesOk(ordered)) return false;
    const aspect = recoveredAspect(ordered, w, h) || sideAspect(ordered);
    if (!aspectOk(aspect)) return false;
    if (edgeContrast(gray, w, h, ordered) < 14) return false;
    return ordered;
  }

  function rdp(points, epsilon) {
    if (points.length < 3) return points.slice();
    let max = 0;
    let index = 0;
    const a = points[0];
    const b = points[points.length - 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i];
      const distance = Math.abs((b.y - a.y) * p.x - (b.x - a.x) * p.y + b.x * a.y - b.y * a.x) / len;
      if (distance > max) {
        max = distance;
        index = i;
      }
    }
    if (max > epsilon) {
      const left = rdp(points.slice(0, index + 1), epsilon);
      const right = rdp(points.slice(index), epsilon);
      return left.slice(0, -1).concat(right);
    }
    return [a, b];
  }

  function convexHull(points) {
    const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    if (sorted.length < 4) return sorted;
    function build(list) {
      const hull = [];
      for (const p of list) {
        while (hull.length >= 2) {
          const a = hull[hull.length - 2];
          const b = hull[hull.length - 1];
          if (cross2(b.x - a.x, b.y - a.y, p.x - b.x, p.y - b.y) <= 0) hull.pop();
          else break;
        }
        hull.push(p);
      }
      return hull;
    }
    const lower = build(sorted);
    const upper = build(sorted.slice().reverse());
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function componentPoints(bin, w, h) {
    const labels = new Int32Array(w * h);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    const groups = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const start = y * w + x;
        if (!bin[start] || labels[start]) continue;
        const stack = [start];
        labels[start] = 1;
        const pts = [];
        while (stack.length) {
          const index = stack.pop();
          const px = index % w;
          const py = (index / w) | 0;
          pts.push({ x: px, y: py });
          for (let k = 0; k < dirs.length; k++) {
            const nx = px + dirs[k][0];
            const ny = py + dirs[k][1];
            if (nx <= 0 || ny <= 0 || nx >= w - 1 || ny >= h - 1) continue;
            const next = ny * w + nx;
            if (bin[next] && !labels[next]) {
              labels[next] = 1;
              stack.push(next);
            }
          }
        }
        if (pts.length >= 40) {
          if (pts.length > 900) {
            const cell = Math.ceil(Math.sqrt(pts.length / 700));
            const seen = new Set();
            const slim = [];
            pts.forEach((p) => {
              const key = ((p.x / cell) | 0) + ":" + ((p.y / cell) | 0);
              if (seen.has(key)) return;
              seen.add(key);
              slim.push(p);
            });
            groups.push(slim);
          } else groups.push(pts);
        }
      }
    }
    groups.sort((a, b) => b.length - a.length);
    return groups.slice(0, 8);
  }

  function quadsFromPoints(points) {
    const hull = convexHull(points);
    if (hull.length < 4) return [];
    if (hull.length === 4) return [hull];
    const found = [];
    const span = Math.max(8, Math.hypot(
      Math.max(...hull.map((p) => p.x)) - Math.min(...hull.map((p) => p.x)),
      Math.max(...hull.map((p) => p.y)) - Math.min(...hull.map((p) => p.y))
    ));
    let simplified = null;
    for (let epsilon = 1.5; epsilon < span * 0.22; epsilon += Math.max(1, span * 0.012)) {
      const reduced = rdp(hull.concat([hull[0]]), epsilon).slice(0, -1);
      if (reduced.length === 4) simplified = reduced;
      if (reduced.length < 4) break;
    }
    if (simplified) found.push(simplified);
    else if (hull.length <= 18) {
      let best = null;
      let bestArea = 0;
      for (let a = 0; a < hull.length; a++) {
        for (let b = a + 1; b < hull.length; b++) {
          for (let c = b + 1; c < hull.length; c++) {
            for (let d = c + 1; d < hull.length; d++) {
              const quad = orderQuad([hull[a], hull[b], hull[c], hull[d]]);
              if (!isConvex(quad)) continue;
              const area = shoelace(quad);
              if (area > bestArea) {
                bestArea = area;
                best = quad;
              }
            }
          }
        }
      }
      if (best) found.push(best);
    }
    return found;
  }

  function closeBinary(bin, w, h) {
    const dil = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        let on = 0;
        for (let ky = -1; ky <= 1 && !on; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            if (bin[i + ky * w + kx]) { on = 1; break; }
          }
        }
        dil[i] = on;
      }
    }
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        let keep = 1;
        for (let ky = -1; ky <= 1 && keep; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            if (!dil[i + ky * w + kx]) { keep = 0; break; }
          }
        }
        out[i] = keep;
      }
    }
    return out;
  }

  function sobelChannel(channel, w, h) {
    const mag = new Float32Array(w * h);
    const gx = new Float32Array(w * h);
    const gy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gxx = -channel[i - w - 1] + channel[i - w + 1] - 2 * channel[i - 1] + 2 * channel[i + 1] - channel[i + w - 1] + channel[i + w + 1];
        const gyy = -channel[i - w - 1] - 2 * channel[i - w] - channel[i - w + 1] + channel[i + w - 1] + 2 * channel[i + w] + channel[i + w + 1];
        gx[i] = gxx;
        gy[i] = gyy;
        mag[i] = Math.hypot(gxx, gyy);
      }
    }
    return { mag, gx, gy };
  }

  function edgeFields(imageData, w, h) {
    const src = imageData.data;
    const count = w * h;
    const value = new Float32Array(count);
    const sat = new Float32Array(count);
    const hueX = new Float32Array(count);
    const hueY = new Float32Array(count);
    for (let i = 0, p = 0; i < src.length; i += 4, p++) {
      const r = src[i] / 255;
      const g = src[i + 1] / 255;
      const b = src[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const delta = max - min;
      let hue = 0;
      if (delta > 1e-4) {
        if (max === r) hue = ((g - b) / delta) % 6;
        else if (max === g) hue = (b - r) / delta + 2;
        else hue = (r - g) / delta + 4;
        if (hue < 0) hue += 6;
        hue /= 6;
      }
      value[p] = max * 255;
      sat[p] = (max === 0 ? 0 : delta / max) * 255;
      const angle = hue * Math.PI * 2;
      hueX[p] = Math.cos(angle) * 255;
      hueY[p] = Math.sin(angle) * 255;
    }
    const blurred = new Uint8Array(count);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        let sum = 0;
        for (let ky = -1; ky <= 1; ky++) {
          for (let kx = -1; kx <= 1; kx++) sum += value[(y + ky) * w + (x + kx)];
        }
        blurred[y * w + x] = (sum / 9) | 0;
      }
    }
    const gV = sobelChannel(value, w, h);
    const gS = sobelChannel(sat, w, h);
    const gHx = sobelChannel(hueX, w, h);
    const gHy = sobelChannel(hueY, w, h);
    const mag = new Float32Array(count);
    const gx = new Float32Array(count);
    const gy = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const hueMag = Math.hypot(gHx.mag[i], gHy.mag[i]) * 0.45;
      const satMag = gS.mag[i] * 1.25;
      const valMag = gV.mag[i];
      if (satMag >= valMag && satMag >= hueMag) {
        mag[i] = satMag;
        gx[i] = gS.gx[i];
        gy[i] = gS.gy[i];
      } else if (hueMag >= valMag) {
        mag[i] = hueMag;
        gx[i] = gHx.gx[i];
        gy[i] = gHx.gy[i];
      } else {
        mag[i] = valMag;
        gx[i] = gV.gx[i];
        gy[i] = gV.gy[i];
      }
    }
    return { blurred, mag, gx, gy };
  }

  function fitLine(points) {
    let mx = 0;
    let my = 0;
    points.forEach((p) => { mx += p.x; my += p.y; });
    mx /= points.length;
    my /= points.length;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    points.forEach((p) => {
      const dx = p.x - mx;
      const dy = p.y - my;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    });
    const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return { mx, my, dx: Math.cos(theta), dy: Math.sin(theta) };
  }

  function intersectLine(a, b) {
    const den = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(den) < 1e-4) return null;
    const t = ((b.mx - a.mx) * b.dy - (b.my - a.my) * b.dx) / den;
    return { x: a.mx + a.dx * t, y: a.my + a.dy * t };
  }

  function quadDistance(a, b) {
    const left = orderQuad(a);
    const right = orderQuad(b);
    return left.reduce((sum, point, index) => sum + dist(point, right[index]), 0) / 4;
  }

  function refineQuad(mag, gx, gy, w, h, quad) {
    const ordered = orderQuad(quad);
    const lines = [];
    const edgeSamples = [];
    for (let i = 0; i < 4; i++) {
      const a = ordered[i];
      const b = ordered[(i + 1) % 4];
      const edx = b.x - a.x;
      const edy = b.y - a.y;
      const len = Math.hypot(edx, edy) || 1;
      const nx = -edy / len;
      const ny = edx / len;
      const samples = [];
      for (let t = 0.1; t <= 0.9; t += 0.04) {
        const x = a.x + edx * t;
        const y = a.y + edy * t;
        let best = null;
        let bestMag = 20;
        for (let o = -8; o <= 8; o++) {
          const sx = Math.round(x + nx * o);
          const sy = Math.round(y + ny * o);
          if (sx < 1 || sy < 1 || sx >= w - 1 || sy >= h - 1) continue;
          const idx = sy * w + sx;
          const strength = mag[idx];
          if (strength < bestMag) continue;
          const align = Math.abs(gx[idx] * nx + gy[idx] * ny) / strength;
          if (align < 0.55) continue;
          bestMag = strength;
          best = { x: sx, y: sy };
        }
        if (best) samples.push(best);
      }
      if (samples.length >= 5) lines.push(fitLine(samples));
      else lines.push(null);
      edgeSamples.push(samples);
    }
    if (lines.filter(Boolean).length < 3) return null;
    const known = [null, null, null, null];
    for (let i = 0; i < 4; i++) {
      const prev = (i + 3) % 4;
      if (lines[prev] && lines[i]) known[i] = intersectLine(lines[prev], lines[i]);
    }
    let corners = known.map((point, index) => point || { x: ordered[index].x, y: ordered[index].y });
    const support = [0, 1, 2, 3].map((index) => Math.min(edgeSamples[(index + 3) % 4].length, edgeSamples[index].length));
    let weak = 0;
    for (let i = 1; i < 4; i++) if (support[i] < support[weak]) weak = i;
    const strongSupport = support.reduce((sum, value, index) => index === weak ? sum : sum + value, 0) / 3;
    if (support[weak] < strongSupport * 0.6) {
      const tl = corners[0];
      const tr = corners[1];
      const br = corners[2];
      const bl = corners[3];
      const filled = [
        { x: tr.x + bl.x - br.x, y: tr.y + bl.y - br.y },
        { x: tl.x + br.x - bl.x, y: tl.y + br.y - bl.y },
        { x: tr.x + bl.x - tl.x, y: tr.y + bl.y - tl.y },
        { x: tl.x + br.x - tr.x, y: tl.y + br.y - tr.y }
      ];
      corners[weak] = filled[weak];
    }
    if (corners.some((point) => !point || !isFinite(point.x) || !isFinite(point.y))) return null;
    if (corners.some((point) => point.x < -6 || point.y < -6 || point.x > w + 6 || point.y > h + 6)) return null;
    const next = orderQuad(corners);
    if (!isConvex(next)) return null;
    const angles = interiorAngles(next);
    if (!angles || angles.some((angle) => angle < 58 || angle > 122)) return null;
    if (quadDistance(next, ordered) > Math.max(w, h) * 0.12) return null;
    return next;
  }

  function detectQuad(imageData, w, h, hint) {
    const fields = edgeFields(imageData, w, h);
    const { blurred, mag } = fields;
    const values = [];
    for (let i = 0; i < mag.length; i++) if (mag[i] > 12) values.push(mag[i]);
    if (!values.length) return null;
    values.sort((a, b) => a - b);
    const floors = [Math.max(32, values[Math.min(values.length - 1, Math.floor(values.length * 0.8))])];
    const loose = values[Math.min(values.length - 1, Math.floor(values.length * 0.62))];
    if (loose < floors[0] - 6) floors.push(Math.max(22, loose));
    let best = null;
    let bestScore = 0;
    for (let pass = 0; pass < floors.length; pass++) {
      const floor = floors[pass];
      const bin = new Uint8Array(w * h);
      for (let i = 0; i < mag.length; i++) if (mag[i] >= floor) bin[i] = 1;
      componentPoints(closeBinary(bin, w, h), w, h).forEach((points) => {
        quadsFromPoints(points).forEach((candidate) => {
          const ordered = quadAccepted(candidate, blurred, w, h);
          if (!ordered) return;
          const refined = refineQuad(fields.mag, fields.gx, fields.gy, w, h, ordered);
          if (!refined || !quadAccepted(refined, blurred, w, h)) return;
          let score = shoelace(refined) * edgeContrast(blurred, w, h, refined);
          if (hint) {
            const gap = quadDistance(refined, hint);
            if (gap > Math.max(w, h) * 0.16) score *= 0.05;
            else score *= 1.5;
          }
          if (score > bestScore) {
            bestScore = score;
            best = refined;
            lastQuality = qualityOf(refined, blurred, w, h);
          }
        });
      });
      if (best) return best;
    }
    return null;
  }

  function qualityOf(quad, blurred, w, h) {
    const aspect = recoveredAspect(quad, w, h) || sideAspect(quad);
    if (!(aspect > 0)) return 0;
    const portrait = aspect >= 1 ? aspect : 1 / aspect;
    if (portrait < 1.45 || portrait > 1.65) return 0;
    const aspectFit = 1 - Math.min(1, Math.abs(portrait - TARGET_ASPECT) / 0.14);
    const contrastFit = Math.max(0, Math.min(1, (edgeContrast(blurred, w, h, quad) - 10) / 28));
    return Math.round(62 + aspectFit * 20 + contrastFit * 18);
  }

  function lockQuad(imageData, w, h, hint) {
    const fields = edgeFields(imageData, w, h);
    const refined = refineQuad(fields.mag, fields.gx, fields.gy, w, h, hint);
    if (!refined) return null;
    if (quadDistance(refined, hint) > Math.max(w, h) * 0.07) return null;
    if (!quadAccepted(refined, fields.blurred, w, h)) return null;
    lastQuality = qualityOf(refined, fields.blurred, w, h);
    return refined;
  }

  function solveHomography(from, to) {
    const a = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const x = from[i].x;
      const y = from[i].y;
      const u = to[i].x;
      const v = to[i].y;
      a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    const n = 8;
    const m = a.map((row, i) => row.concat(b[i]));
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
      if (Math.abs(m[pivot][col]) < 1e-10) return null;
      const tmp = m[col];
      m[col] = m[pivot];
      m[pivot] = tmp;
      const div = m[col][col];
      for (let k = col; k <= n; k++) m[col][k] /= div;
      for (let row = 0; row < n; row++) {
        if (row === col) continue;
        const factor = m[row][col];
        for (let k = col; k <= n; k++) m[row][k] -= factor * m[col][k];
      }
    }
    return m.map((row) => row[n]);
  }

  function applyHomography(h, x, y) {
    const w = h[6] * x + h[7] * y + 1;
    return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
  }

  function warpToCard(source, corners) {
    const h = solveHomography(
      [{ x: 0, y: 0 }, { x: OUT_W - 1, y: 0 }, { x: OUT_W - 1, y: OUT_H - 1 }, { x: 0, y: OUT_H - 1 }],
      corners
    );
    if (!h) return null;
    const sw = source.width;
    const sh = source.height;
    const srcCtx = source.getContext("2d", { willReadFrequently: true });
    const src = srcCtx.getImageData(0, 0, sw, sh).data;
    const canvas = document.createElement("canvas");
    canvas.width = OUT_W;
    canvas.height = OUT_H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const out = ctx.createImageData(OUT_W, OUT_H);
    const dst = out.data;
    for (let y = 0; y < OUT_H; y++) {
      for (let x = 0; x < OUT_W; x++) {
        const p = applyHomography(h, x, y);
        const sx = p.x;
        const sy = p.y;
        const di = (y * OUT_W + x) * 4;
        if (sx < 0 || sy < 0 || sx >= sw - 1 || sy >= sh - 1) {
          dst[di + 3] = 255;
          continue;
        }
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const dx = sx - x0;
        const dy = sy - y0;
        const i00 = (y0 * sw + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + sw * 4;
        const i11 = i01 + 4;
        for (let c = 0; c < 3; c++) {
          const value = src[i00 + c] * (1 - dx) * (1 - dy)
            + src[i10 + c] * dx * (1 - dy)
            + src[i01 + c] * (1 - dx) * dy
            + src[i11 + c] * dx * dy;
          dst[di + c] = value;
        }
        dst[di + 3] = 255;
      }
    }
    normalizeCard(dst);
    ctx.putImageData(out, 0, 0);
    return canvas;
  }

  function normalizeCard(data) {
    const hist = new Uint32Array(256);
    let sum = 0;
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const y = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) | 0;
      hist[Math.max(0, Math.min(255, y))]++;
      sum += y;
    }
    const mean = sum / count;
    let acc = 0;
    let p5 = 0;
    let p95 = 255;
    let sawLow = false;
    const lowMark = count * 0.05;
    const highMark = count * 0.95;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (!sawLow && acc >= lowMark) {
        p5 = i;
        sawLow = true;
      }
      if (acc >= highMark) {
        p95 = i;
        break;
      }
    }
    const spread = p95 - p5;
    const dark = mean < 92;
    const hazy = spread < 46;
    if (!dark && !hazy) return;
    const gamma = dark
      ? Math.max(0.62, Math.min(0.96, Math.log(0.48) / Math.log(Math.max(0.08, mean / 255))))
      : 1;
    const low = p5;
    const high = Math.max(low + 16, p95);
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        let value = data[i + c] / 255;
        if (gamma !== 1) value = Math.pow(Math.max(0, value), gamma);
        value = (value * 255 - low) / (high - low);
        value = 12 + value * 231;
        data[i + c] = value < 12 ? 12 : value > 243 ? 243 : value;
      }
    }
  }

  function readRecent() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(parsed) ? parsed.filter((item) => item && item.src) : [];
    } catch (error) {
      return [];
    }
  }

  function hasNonBlackContent(canvas) {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let visiblePixels = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const luminance = pixels[index] * 0.299 + pixels[index + 1] * 0.587 + pixels[index + 2] * 0.114;
      if (luminance > 18) visiblePixels += 1;
    }
    return visiblePixels > canvas.width * canvas.height * 0.02;
  }

  function rememberScan(dataUrl) {
    if (!dataUrl) return;
    const items = readRecent().filter((item) => item.src !== dataUrl);
    items.unshift({ src: dataUrl, at: Date.now() });
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(items.slice(0, 12))); } catch (error) {}
  }

  const api = { detectQuad, orderQuad, solveHomography, applyHomography, aspectOk, recoveredAspect };
  root.SmartCardScanner = api;

  if (typeof document === "undefined") return;

  const ui = {
    modal: null,
    video: null,
    canvas: null,
    preview: null,
    actions: null,
    shutterRow: null,
    status: null,
    error: null,
    recent: null,
    recentList: null,
    shutter: null
  };
  let stream = null;
  let mode = "post";
  let options = {};
  let loopOn = false;
  let detecting = false;
  let smoothed = null;
  let stableFrames = 0;
  let missFrames = 0;
  let jumpCandidate = null;
  let jumpCount = 0;
  let displayedRate = 0;
  let highSince = 0;
  let highCount = 0;
  let frameFresh = false;
  let pendingFile = null;
  let pendingRecentUrl = "";
  let previewUrl = "";
  let phase = "closed";
  let scanSessionId = 0;
  let workCanvas = null;

  function ensureDom() {
    if (ui.modal) return;
    const modal = document.createElement("div");
    modal.id = "smart-card-scanner-modal";
    modal.hidden = true;
    modal.innerHTML = [
      '<video id="smart-card-scanner-vid" autoplay playsinline muted></video>',
      '<canvas id="smart-card-scanner-canvas"></canvas>',
      '<div id="smart-card-scanner-ui">',
      '<button type="button" id="smart-card-scanner-close" aria-label="閉じる">×</button>',
      '<div id="smart-card-scanner-guide"></div>',
      '<div id="smart-card-scanner-meter">',
      '<div class="meter-ring">',
      '<svg viewBox="0 0 72 72" aria-hidden="true"><circle class="track" cx="36" cy="36" r="30"></circle><circle id="smart-card-scanner-ring" class="value" cx="36" cy="36" r="30"></circle></svg>',
      '<strong id="smart-card-scanner-rate">0%</strong>',
      "</div>",
      '<span id="smart-card-scanner-rate-label">検出率</span>',
      '<div id="smart-card-scanner-hold" aria-hidden="true"><span></span></div>',
      "</div>",
      '<p id="smart-card-scanner-status">トレカを映してください</p>',
      '<div id="smart-card-scanner-shutter-row">',
      '<button type="button" id="smart-card-scanner-gallery" aria-label="アルバムから選ぶ"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8.2" cy="10" r="1.5" fill="currentColor"/><path d="M4.5 16.2l4.2-4.1 3.1 3 2.4-2.3 5.3 3.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>',
      '<button type="button" id="smart-card-scanner-shutter" aria-label="撮影"></button>',
      "<span></span>",
      "</div>",
      '<img id="smart-card-scanner-preview" alt="撮影した写真のプレビュー" hidden>',
      '<div id="smart-card-scanner-preview-actions" hidden>',
      '<button type="button" id="smart-card-scanner-retake">撮り直す</button>',
      '<button type="button" id="smart-card-scanner-use">この写真を使う</button>',
      "</div>",
      '<p id="smart-card-scanner-error" hidden></p>',
      '<section id="smart-card-scanner-recent" aria-label="最近のスキャン">',
      '<button type="button" id="smart-card-scanner-recent-handle">最近のスキャン</button>',
      '<div id="smart-card-scanner-recent-list"></div>',
      "</section>",
      "</div>"
    ].join("");
    document.body.appendChild(modal);
    ui.modal = modal;
    ui.video = modal.querySelector("#smart-card-scanner-vid");
    ui.canvas = modal.querySelector("#smart-card-scanner-canvas");
    ui.preview = modal.querySelector("#smart-card-scanner-preview");
    ui.actions = modal.querySelector("#smart-card-scanner-preview-actions");
    ui.shutterRow = modal.querySelector("#smart-card-scanner-shutter-row");
    ui.status = modal.querySelector("#smart-card-scanner-status");
    ui.rate = modal.querySelector("#smart-card-scanner-rate");
    ui.rateRing = modal.querySelector("#smart-card-scanner-ring");
    ui.meter = modal.querySelector("#smart-card-scanner-meter");
    ui.holdBar = modal.querySelector("#smart-card-scanner-hold span");
    ui.error = modal.querySelector("#smart-card-scanner-error");
    ui.recent = modal.querySelector("#smart-card-scanner-recent");
    ui.recentList = modal.querySelector("#smart-card-scanner-recent-list");
    ui.shutter = modal.querySelector("#smart-card-scanner-shutter");
    pinVideo();
    modal.querySelector("#smart-card-scanner-close").addEventListener("click", close);
    modal.querySelector("#smart-card-scanner-use").addEventListener("click", usePhoto);
    modal.querySelector("#smart-card-scanner-retake").addEventListener("click", retake);
    ui.shutter.addEventListener("click", () => {
      try { window.kpFireHaptic?.("light"); } catch (_) {}
      capture(false);
    });
    modal.querySelector("#smart-card-scanner-gallery").addEventListener("click", chooseGallery);
    modal.querySelector("#smart-card-scanner-recent-handle").addEventListener("click", () => {
      ui.recent.classList.toggle("is-open");
    });
    window.addEventListener("resize", resizeCanvas);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stopStream();
      else if (phase === "live") startStream();
    });
    window.addEventListener("pagehide", stopStream);
  }

  function pinVideo() {
    const video = ui.video;
    if (!video) return;
    ["position", "inset", "top", "right", "bottom", "left", "width", "height", "object-fit", "transform"].forEach((prop) => {
      video.style.removeProperty(prop);
    });
    video.style.setProperty("position", "fixed", "important");
    video.style.setProperty("inset", "0", "important");
    video.style.setProperty("width", "100vw", "important");
    video.style.setProperty("height", "100dvh", "important");
    video.style.setProperty("max-width", "none", "important");
    video.style.setProperty("max-height", "none", "important");
    video.style.setProperty("object-fit", "cover", "important");
    video.style.setProperty("object-position", "center center", "important");
    video.style.setProperty("transform", "none", "important");
    video.style.setProperty("z-index", "1", "important");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.playsInline = true;
    video.muted = true;
  }

  function resizeCanvas() {
    const canvas = ui.canvas;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(window.innerWidth * dpr));
    const height = Math.max(1, Math.round(window.innerHeight * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }

  function setStatus(text) {
    if (ui.status) ui.status.textContent = text;
  }

  function showError(message) {
    if (!ui.error) return;
    ui.error.hidden = !message;
    ui.error.textContent = message || "";
  }

  function renderRecent() {
    if (!ui.recentList) return;
    const items = readRecent();
    ui.recentList.innerHTML = items.length
      ? items.map((item) => `<img src="${item.src}" alt="最近のスキャン">`).join("")
      : '<p style="margin:8px 0 0;color:rgba(255,255,255,.72);font-size:12px;">まだスキャンはありません</p>';
  }

  function stopStream() {
    const current = stream;
    stream = null;
    if (current) current.getTracks().forEach((track) => track.stop());
    if (ui.video) {
      ui.video.pause();
      ui.video.srcObject = null;
      try { ui.video.load(); } catch (error) {}
    }
  }

  async function startStream() {
    stopStream();
    pinVideo();
    showError("");
    const video = ui.video;
    let next;
    try {
      next = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      });
    } catch (error) {
      showError("カメラを起動できません。アルバムから選んでください。");
      return;
    }
    if (phase !== "live") {
      next.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = next;
    const track = next.getVideoTracks()[0];
    const caps = track?.getCapabilities?.() || {};
    const advanced = [];
    if (caps.focusMode?.includes("continuous")) advanced.push({ focusMode: "continuous" });
    if (caps.exposureMode?.includes("continuous")) advanced.push({ exposureMode: "continuous" });
    if (advanced.length && track.applyConstraints) {
      try { await track.applyConstraints({ advanced }); } catch (error) {}
    }
    video.srcObject = next;
    pinVideo();
    try { await video.play(); } catch (error) {}
  }

  function normToViewport(point) {
    const video = ui.video;
    const rect = video.getBoundingClientRect();
    const srcW = video.videoWidth;
    const srcH = video.videoHeight;
    if (!(srcW > 0 && srcH > 0 && rect.width > 0 && rect.height > 0)) return null;
    const scale = Math.max(rect.width / srcW, rect.height / srcH);
    const drawnW = srcW * scale;
    const drawnH = srcH * scale;
    return {
      x: rect.left + (rect.width - drawnW) / 2 + point.x * drawnW,
      y: rect.top + (rect.height - drawnH) / 2 + point.y * drawnH
    };
  }

  function viewportCardOk(norm) {
    if (!norm || norm.length !== 4) return false;
    if (norm.some((point) => point.x < 0 || point.y < 0 || point.x > 1 || point.y > 1)) return false;
    const view = norm.map(normToViewport);
    if (view.some((point) => !point)) return false;
    const rect = ui.video.getBoundingClientRect();
    const pad = 6;
    if (view.some((point) => point.x < rect.left - pad || point.y < rect.top - pad || point.x > rect.right + pad || point.y > rect.bottom + pad)) return false;
    const area = shoelace(view) / (rect.width * rect.height);
    if (area < 0.1 || area >= 0.55) return false;
    const cx = view.reduce((sum, point) => sum + point.x, 0) / 4;
    const cy = view.reduce((sum, point) => sum + point.y, 0) / 4;
    if (Math.abs(cx - (rect.left + rect.width / 2)) > rect.width * 0.25) return false;
    if (Math.abs(cy - (rect.top + rect.height / 2)) > rect.height * 0.25) return false;
    const width = (dist(view[0], view[1]) + dist(view[3], view[2])) / 2;
    const height = (dist(view[0], view[3]) + dist(view[1], view[2])) / 2;
    const portrait = height >= width ? height / width : width / height;
    return portrait >= 1.45 && portrait <= 1.65;
  }

  function drawCorners(corners, rate, colorOverride) {
    const canvas = ui.canvas;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!corners || !ui.video.videoWidth) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const view = corners.map(normToViewport);
    if (view.some((point) => !point)) return;
    const color = colorOverride || (rate > 90 ? "#34d399" : "#fbbf24");
    ctx.beginPath();
    view.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
    ctx.closePath();
    ctx.lineWidth = colorOverride ? 5 : 3;
    ctx.strokeStyle = color;
    ctx.stroke();
    view.forEach((point) => {
      ctx.beginPath();
      ctx.arc(point.x, point.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#111";
      ctx.stroke();
    });
  }

  function paintRate(rate, hold) {
    const shown = Math.max(0, Math.min(100, Math.round(rate)));
    if (ui.rate) ui.rate.textContent = shown + "%";
    if (ui.rateRing) {
      const length = 2 * Math.PI * 30;
      ui.rateRing.style.strokeDasharray = String(length);
      ui.rateRing.style.strokeDashoffset = String(length * (1 - shown / 100));
    }
    if (ui.meter) {
      ui.meter.classList.toggle("is-low", shown < 50);
      ui.meter.classList.toggle("is-mid", shown >= 50 && shown <= 90);
      ui.meter.classList.toggle("is-high", shown > 90);
    }
    if (ui.holdBar) ui.holdBar.style.width = Math.round(hold * 100) + "%";
  }

  function smoothCorners(next) {
    if (!next) {
      smoothed = null;
      stableFrames = 0;
      jumpCount = 0;
      return null;
    }
    missFrames = 0;
    if (!smoothed) {
      smoothed = next.map((point) => ({ x: point.x, y: point.y }));
      stableFrames = 0;
      jumpCount = 0;
      return smoothed;
    }
    const shift = next.reduce((sum, point, index) => sum + dist(point, smoothed[index]), 0) / 4;
    const size = (
      dist(smoothed[0], smoothed[1]) + dist(smoothed[1], smoothed[2])
      + dist(smoothed[2], smoothed[3]) + dist(smoothed[3], smoothed[0])
    ) / 4;
    const ratio = size > 0 ? shift / size : 1;
    const alpha = ratio >= 0.035 ? 0.8 : 0.2;
    smoothed = smoothed.map((point, index) => ({
      x: point.x * (1 - alpha) + next[index].x * alpha,
      y: point.y * (1 - alpha) + next[index].y * alpha
    }));
    stableFrames = ratio < 0.03 ? stableFrames + 1 : 0;
    return smoothed;
  }

  function detectFrame() {
    const video = ui.video;
    if (!video.videoWidth || !video.videoHeight) return null;
    const scale = DETECT_WIDTH / video.videoWidth;
    const w = DETECT_WIDTH;
    const h = Math.max(32, Math.round(video.videoHeight * scale));
    if (!workCanvas) workCanvas = document.createElement("canvas");
    workCanvas.width = w;
    workCanvas.height = h;
    const ctx = workCanvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    const image = ctx.getImageData(0, 0, w, h);
    const hint = smoothed ? smoothed.map((point) => ({
      x: point.x * w,
      y: point.y * h
    })) : null;
    frameFresh = false;
    lastQuality = 0;
    const quad = (hint && lockQuad(image, w, h, hint)) || detectQuad(image, w, h, hint);
    if (!quad) return null;
    const norm = quad.map((point) => ({ x: point.x / w, y: point.y / h }));
    if (!viewportCardOk(norm)) return null;
    frameFresh = true;
    return norm;
  }

  let lastDetectAt = 0;
  let recognitionUrl = "";

  function loop() {
    if (!loopOn || phase !== "live") return;
    const video = ui.video;
    const step = (time) => {
      if (!loopOn || phase !== "live") return;
      if (detecting) {
        loop();
        return;
      }
      detecting = true;
      try {
        const detected = detectFrame();
        if (!detected) {
          smoothed = null;
          displayedRate = 0;
          lastQuality = 0;
          highCount = 0;
          highSince = 0;
          frameFresh = false;
          paintRate(0, 0);
          drawCorners(null);
          const guide = document.getElementById("smart-card-scanner-guide");
          if (guide) guide.classList.remove("is-tracking");
          setStatus("トレカを映してください");
        } else {
          const corners = smoothCorners(detected);
          displayedRate = lastQuality;
          const ready = frameFresh && lastQuality > 90;
          if (ready) {
            highCount += 1;
            if (!highSince) highSince = time;
          } else {
            highCount = 0;
            highSince = 0;
          }
          const hold = highSince ? Math.min(1, (time - highSince) / 300) : 0;
          paintRate(displayedRate, hold);
          drawCorners(corners, displayedRate);
          const guide = document.getElementById("smart-card-scanner-guide");
          if (guide) guide.classList.toggle("is-tracking", !!corners);
          if (ready && (highCount >= 3 || hold >= 1)) {
            setStatus("撮影します");
            capture(true);
            return;
          }
          setStatus(ready ? "動かさないでください" : "認識を続けています");
        }
      } catch (error) {
        console.warn("smart card detect failed", error);
      } finally {
        detecting = false;
      }
      loop();
    };
    if (video && video.srcObject && video.requestVideoFrameCallback) video.requestVideoFrameCallback(step);
    else requestAnimationFrame(step);
  }

  function grabSourceCanvas() {
    const video = ui.video;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    return canvas;
  }

  function hasVisibleFrame(source) {
    const sample = document.createElement("canvas");
    sample.width = 32;
    sample.height = 32;
    const context = sample.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    context.drawImage(source, 0, 0, sample.width, sample.height);
    const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
    let visiblePixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 20) visiblePixels += 1;
    }
    return visiblePixels > sample.width * sample.height * 0.01;
  }

  function guideCornersInVideo() {
    const video = ui.video;
    const guide = document.getElementById("smart-card-scanner-guide");
    if (!video || !guide || !video.videoWidth || !video.videoHeight) return null;
    const videoRect = video.getBoundingClientRect();
    const frameRect = guide.getBoundingClientRect();
    if (!(videoRect.width > 0 && frameRect.width > 0)) return null;
    const scale = Math.max(videoRect.width / video.videoWidth, videoRect.height / video.videoHeight);
    const drawnW = video.videoWidth * scale;
    const drawnH = video.videoHeight * scale;
    const ox = videoRect.left + (videoRect.width - drawnW) / 2;
    const oy = videoRect.top + (videoRect.height - drawnH) / 2;
    const toVideo = (x, y) => ({
      x: Math.max(0, Math.min(video.videoWidth - 1, (x - ox) / scale)),
      y: Math.max(0, Math.min(video.videoHeight - 1, (y - oy) / scale))
    });
    return [
      toVideo(frameRect.left, frameRect.top),
      toVideo(frameRect.right, frameRect.top),
      toVideo(frameRect.right, frameRect.bottom),
      toVideo(frameRect.left, frameRect.bottom)
    ];
  }

  function coverFitCard(source) {
    const fitted = document.createElement("canvas");
    fitted.width = OUT_W;
    fitted.height = OUT_H;
    const ctx = fitted.getContext("2d");
    const target = OUT_W / OUT_H;
    const srcAspect = source.width / source.height;
    let sx = 0;
    let sy = 0;
    let sw = source.width;
    let sh = source.height;
    if (srcAspect > target) {
      sw = source.height * target;
      sx = (source.width - sw) / 2;
    } else {
      sh = source.width / target;
      sy = (source.height - sh) / 2;
    }
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, OUT_W, OUT_H);
    return fitted;
  }

  function canvasToFile(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) reject(new Error("写真データを作成できませんでした。"));
        else resolve(new File([blob], "smart-card.jpg", { type: "image/jpeg" }));
      }, "image/jpeg", 0.92);
    });
  }

  async function finishScan(source, normCorners, auto, requestId) {
    const pixels = normCorners.map((point) => ({
      x: point.x * source.width,
      y: point.y * source.height
    }));
    const warped = warpToCard(source, pixels) || coverFitCard(source);
    const file = await canvasToFile(warped);
    if (requestId !== scanSessionId || phase === "closed") return;
    recognitionUrl = warped.toDataURL("image/jpeg", 0.88);
    try {
      const thumb = document.createElement("canvas");
      thumb.width = 110;
      thumb.height = 170;
      thumb.getContext("2d").drawImage(warped, 0, 0, 110, 170);
      if (hasNonBlackContent(thumb)) {
        pendingRecentUrl = thumb.toDataURL("image/jpeg", 0.72);
      }
    } catch (error) {
      console.warn("smart card recent thumbnail check failed", error);
    }
    if (auto) {
      try { window.kpFireHaptic?.("light"); } catch (_) {}
    }
    pendingFile = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    ui.preview.src = previewUrl;
    ui.preview.hidden = false;
    ui.actions.hidden = false;
    ui.shutterRow.hidden = true;
    ui.modal.classList.add("is-preview");
    stopStream();
    phase = "preview";
  }

  function usePhoto() {
    if (phase !== "preview" || !pendingFile) return;
    if (pendingRecentUrl) {
      rememberScan(pendingRecentUrl);
      renderRecent();
    }
    deliver(pendingFile, scanSessionId);
  }

  async function retake() {
    const requestId = scanSessionId;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
    pendingFile = null;
    pendingRecentUrl = "";
    recognitionUrl = "";
    ui.preview.removeAttribute("src");
    ui.preview.hidden = true;
    ui.actions.hidden = true;
    ui.shutterRow.hidden = false;
    ui.modal.classList.remove("is-preview");
    smoothed = null;
    stableFrames = 0;
    phase = "live";
    setStatus("トレカを映してください");
    await startStream();
    if (requestId !== scanSessionId || phase !== "live") return;
    loopOn = true;
    requestAnimationFrame(loop);
  }

  async function capture(auto) {
    if (phase !== "live" || !ui.video.videoWidth) return;
    const requestId = scanSessionId;
    const corners = smoothed && smoothed.length === 4 ? smoothed.map((point) => ({ x: point.x, y: point.y })) : null;
    if (!corners || !viewportCardOk(corners)) {
      displayedRate = 0;
      paintRate(0, 0);
      showError("カードを枠の中に合わせてください。");
      return;
    }
    showError("");
    phase = "capturing";
    loopOn = false;
    if (auto) drawCorners(corners, 100, "#ec4899");
    try {
      const source = grabSourceCanvas();
      if (!hasVisibleFrame(source)) {
        showError("カメラ映像がまだ表示されていません。映像が表示されてから撮影してください。");
        phase = "live";
        loopOn = true;
        requestAnimationFrame(loop);
        return;
      }
      await finishScan(source, corners, auto, requestId);
    } catch (error) {
      if (requestId !== scanSessionId || phase === "closed") return;
      console.error(error);
      showError("撮影できませんでした。もう一度お試しください。");
      phase = "live";
      loopOn = true;
      requestAnimationFrame(loop);
    }
  }

  function resolveInput(nextMode, nextOptions) {
    if (nextOptions.inputElement instanceof HTMLInputElement) return nextOptions.inputElement;
    if (nextOptions.inputId) return document.getElementById(nextOptions.inputId);
    if (nextMode === "mycards") return document.querySelector("input[onchange*='runMyCardsImageSearch']");
    if (nextMode === "binder") return document.getElementById("digital-binder-files");
    if (nextMode === "binder-card") return document.getElementById("digital-binder-card-file");
    return document.getElementById("post-photo-input") || document.getElementById("post-camera-input");
  }

  function deliver(file, requestId) {
    if (requestId !== scanSessionId || phase === "closed") return;
    const side = options.side === "back" || /(?:^|[-_])back(?:$|[-_])/i.test(String(mode)) ? "back" : "front";
    window.__singleGuideMode = mode;
    window.__singleGuideSide = side;
    window.__fromGuide = true;
    if (mode === "mycards" || mode === "post") window.__guideCamSearch = true;
    if (mode === "post") window._requestSellAiSearch = true;
    if (recognitionUrl) {
      if (!(window.__singleGuideRecognitionFramesByFile instanceof WeakMap)) {
        window.__singleGuideRecognitionFramesByFile = new WeakMap();
      }
      window.__singleGuideRecognitionFramesByFile.set(file, [recognitionUrl]);
      window.__singleGuideRecognitionFrames = [recognitionUrl];
    }
    const onComplete = options.onComplete;
    const snapshot = options;
    close();
    if (typeof onComplete === "function") {
      Promise.resolve(onComplete(file, { mode, side })).catch((error) => {
        console.error(error);
        window.showToast?.("撮影した画像を読み込めませんでした。", "error");
      });
      return;
    }
    const input = resolveInput(mode, snapshot);
    if (!input) {
      window.showToast?.("画像の受け渡し先が見つかりません。", "error");
      return;
    }
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("画像を読み込めませんでした。"));
      image.src = src;
    });
  }

  async function prepareGalleryFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const image = await loadImage(url);
      const maxEdge = 1600;
      const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
      const source = document.createElement("canvas");
      source.width = Math.max(1, Math.round(image.width * scale));
      source.height = Math.max(1, Math.round(image.height * scale));
      source.getContext("2d").drawImage(image, 0, 0, source.width, source.height);
      const detScale = DETECT_WIDTH / source.width;
      const dw = DETECT_WIDTH;
      const dh = Math.max(32, Math.round(source.height * detScale));
      const det = document.createElement("canvas");
      det.width = dw;
      det.height = dh;
      const detCtx = det.getContext("2d", { willReadFrequently: true });
      detCtx.drawImage(source, 0, 0, dw, dh);
      const quad = detectQuad(detCtx.getImageData(0, 0, dw, dh), dw, dh);
      if (!quad) return null;
      const norm = quad.map((point) => ({ x: point.x / dw, y: point.y / dh }));
      const area = shoelace(norm);
      const cx = norm.reduce((sum, point) => sum + point.x, 0) / 4;
      const cy = norm.reduce((sum, point) => sum + point.y, 0) / 4;
      const width = (dist(norm[0], norm[1]) + dist(norm[3], norm[2])) / 2;
      const height = (dist(norm[0], norm[3]) + dist(norm[1], norm[2])) / 2;
      const portrait = height >= width ? height / width : width / height;
      if (norm.some((point) => point.x < 0 || point.y < 0 || point.x > 1 || point.y > 1)) return null;
      if (area < 0.1 || area >= 0.55) return null;
      if (Math.abs(cx - 0.5) > 0.25 || Math.abs(cy - 0.5) > 0.25) return null;
      if (portrait < 1.45 || portrait > 1.65) return null;
      return { source, corners: norm };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function chooseGallery() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.hidden = true;
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      const requestId = scanSessionId;
      try {
        const prepared = await prepareGalleryFile(file);
        if (requestId !== scanSessionId || phase !== "live") return;
        if (!prepared) {
          showError("トレカを認識できませんでした。中央に大きく写してください。");
          return;
        }
        loopOn = false;
        phase = "capturing";
        stopStream();
        await finishScan(prepared.source, prepared.corners, false, requestId);
      } catch (error) {
        if (requestId !== scanSessionId || phase === "closed") return;
        console.error(error);
        showError("画像を読み込めませんでした。別の写真を選んでください。");
      }
    }, { once: true });
    document.body.appendChild(input);
    input.click();
  }

  function close() {
    scanSessionId += 1;
    phase = "closed";
    loopOn = false;
    stopStream();
    smoothed = null;
    stableFrames = 0;
    missFrames = 0;
    jumpCount = 0;
    jumpCandidate = null;
    lastQuality = 0;
    displayedRate = 0;
    highSince = 0;
    highCount = 0;
    frameFresh = false;
    pendingFile = null;
    pendingRecentUrl = "";
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
    if (ui.modal) {
      ui.modal.classList.remove("is-preview");
      ui.modal.hidden = true;
    }
    if (ui.preview) {
      ui.preview.removeAttribute("src");
      ui.preview.hidden = true;
    }
    if (ui.actions) ui.actions.hidden = true;
    if (ui.shutterRow) ui.shutterRow.hidden = false;
    document.body.style.overflow = "";
  }

  async function open(nextMode, nextOptions) {
    ensureDom();
    try { root.closeSingleGuideCam?.(); } catch (error) {}
    const requestId = ++scanSessionId;
    mode = nextMode || "post";
    options = nextOptions && typeof nextOptions === "object" ? nextOptions : {};
    window.__singleGuideMode = mode;
    window.__singleGuideSide = options.side === "back" || /back/i.test(String(mode)) ? "back" : "front";
    pendingFile = null;
    pendingRecentUrl = "";
    smoothed = null;
    stableFrames = 0;
    missFrames = 0;
    jumpCount = 0;
    jumpCandidate = null;
    lastQuality = 0;
    displayedRate = 0;
    highSince = 0;
    highCount = 0;
    frameFresh = false;
    ui.modal.hidden = false;
    ui.modal.classList.remove("is-preview");
    ui.preview.hidden = true;
    ui.actions.hidden = true;
    ui.shutterRow.hidden = false;
    document.body.style.overflow = "hidden";
    pinVideo();
    resizeCanvas();
    renderRecent();
    setStatus("トレカを映してください");
    paintRate(0, 0);
    showError("");
    phase = "live";
    await startStream();
    if (requestId !== scanSessionId || phase !== "live") return;
    loopOn = true;
    requestAnimationFrame(loop);
  }

  api.open = open;
  api.close = close;
  const previousOpen = root.openSingleGuideCam;
  root.__previousOpenSingleGuideCam = previousOpen;
  if (cameraConfig.useSmartCardScanner) {
    root.openSingleGuideCam = function (nextMode, nextOptions) {
      return open(nextMode, nextOptions);
    };
  }
})(typeof window !== "undefined" ? window : globalThis);
