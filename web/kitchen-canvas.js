// Projects the same Three.js meshes onto a depth-buffered Canvas2D surface.
export function createCanvasRenderer(canvas, matrix) {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvas2D unavailable");
  let width, height, pixels, image, depth;
  let lastFrame = -Infinity;

  function setSize(w, h) {
    const ratio = Math.min(1, 785 / w, 520 / h);
    width = canvas.width = Math.max(1, Math.round(w * ratio));
    height = canvas.height = Math.max(1, Math.round(h * ratio));
    image = context.createImageData(width, height);
    pixels = image.data;
    depth = new Float32Array(width * height);
    lastFrame = -Infinity;
  }

  function drawTriangle(a, b, c, vertices, color, light, alpha = 1) {
    const x = vertices[a], y = vertices[a + 1];
    const bx = vertices[b] - x, by = vertices[b + 1] - y;
    const cx = vertices[c] - x, cy = vertices[c + 1] - y;
    const area = bx * cy - cx * by;
    if (area >= -.01) return;
    const left = Math.max(0, Math.ceil(x + Math.min(0, bx, cx) - .5));
    const top = Math.max(0, Math.ceil(y + Math.min(0, by, cy) - .5));
    const right = Math.min(width - 1, Math.floor(x + Math.max(0, bx, cx) - .5));
    const bottom = Math.min(height - 1, Math.floor(y + Math.max(0, by, cy) - .5));
    const az = vertices[a + 2];
    const bz = vertices[b + 2] - az;
    const cz = vertices[c + 2] - az;
    const r = Math.min(255, Math.round((color >> 16) * light * alpha));
    const g = Math.min(255, Math.round((color >> 8 & 255) * light * alpha));
    const blue = Math.min(255, Math.round((color & 255) * light * alpha));
    const mix = 1 - alpha;
    const du = cy / area;
    const dv = -by / area;
    const dz = bz * du + cz * dv;
    for (let row = top; row <= bottom; row++) {
      const xx = left + .5 - x, yy = row + .5 - y;
      let u = (xx * cy - yy * cx) / area;
      let v = (yy * bx - xx * by) / area;
      let z = az + u * bz + v * cz;
      let index = row * width + left;
      for (let col = left; col <= right; col++, index++, u += du, v += dv, z += dz) {
        if (u < -.00001 || v < -.00001 || u + v > 1.00001 || z >= depth[index]) continue;
        const at = index * 4;
        if (alpha === 1) depth[index] = z;
        pixels[at] = r + pixels[at] * mix;
        pixels[at + 1] = g + pixels[at + 1] * mix;
        pixels[at + 2] = blue + pixels[at + 2] * mix;
      }
    }
  }

  function render(scene, camera) {
    const now = performance.now();
    if (now - lastFrame < 56) return;
    lastFrame = now;
    depth.fill(Infinity);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 23;
      pixels[i + 1] = 72;
      pixels[i + 2] = 68;
      pixels[i + 3] = 255;
    }

    const transparent = [];
    scene.traverseVisible(mesh => {
      if (!mesh.isMesh) return;
      const { geometry, material } = mesh;
      if (material.opacity < .015) return;
      const positions = geometry.attributes.position.array;
      const normals = geometry.attributes.normal.array;
      const indices = geometry.index?.array;
      const color = material.color.getHex();
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
      const m = matrix.elements;
      const vertices = new Float32Array(positions.length);
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i], y = positions[i + 1], z = positions[i + 2];
        vertices[i] = (1 + m[0] * x + m[4] * y + m[8] * z + m[12]) * width / 2;
        vertices[i + 1] = (1 - m[1] * x - m[5] * y - m[9] * z - m[13]) * height / 2;
        vertices[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      }
      const length = indices?.length ?? positions.length / 3;
      for (let i = 0; i < length; i += 3) {
        const a = (indices ? indices[i] : i) * 3;
        const b = (indices ? indices[i + 1] : i + 1) * 3;
        const c = (indices ? indices[i + 2] : i + 2) * 3;
        const sunlight = Math.max(0, (normals[a + 1] + normals[b + 1] + normals[c + 1]) / 3 - normals[a] * .36);
        const light = .77 + .39 * sunlight + (material.emissiveIntensity || 0) * (material.emissive?.r || 0) * .18;
        if (material.opacity === 1) drawTriangle(a, b, c, vertices, color, light);
        else transparent.push({ a, b, c, vertices, color, light, alpha: material.opacity,
          z: vertices[a + 2] + vertices[b + 2] + vertices[c + 2] });
      }
    });
    transparent.sort((a, b) => b.z - a.z);
    for (const { a, b, c, vertices, color, light, alpha } of transparent) {
      drawTriangle(a, b, c, vertices, color, light, alpha);
    }
    context.putImageData(image, 0, 0);
  }

  return { setSize, render, dispose() {}, forceContextLoss() {} };
}
