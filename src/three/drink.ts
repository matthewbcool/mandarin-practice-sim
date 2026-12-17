import * as THREE from "three";
import type { Order } from "../game/types";

// The three stops run from the top of the tea to the base of the cup.
const blends: Record<string, [string, string, string]> = {
  "milk-tea": ["#ffe3aa", "#dea374", "#a25c37"],
  "oolong-milk-tea": ["#ffe4ae", "#c49255", "#75472d"],
  "black-tea-latte": ["#ae5629", "#e0a875", "#fff2ce"],
  "tieguanyin-milk-tea": ["#e8c88a", "#af774b", "#683c29"],
  "brown-sugar-boba-milk": ["#fff6da", "#ffdfae", "#944023"],
  "taro-milk": ["#ffeadc", "#cca2d6", "#925896"],
  "matcha-latte": ["#6d973e", "#a5c56b", "#fff0c7"],
  "black-tea": ["#dd852a", "#ab4219", "#66220f"],
  "green-tea": ["#f3e17c", "#b6c251", "#869439"],
  "oolong-tea": ["#f7cc6e", "#d78930", "#894516"],
  sijichun: ["#f9efad", "#d4d765", "#8eac52"],
  "wintermelon-lemon": ["#ffe896", "#f4bd46", "#ca701f"],
  "lemon-black-tea": ["#ffca4f", "#d77926", "#8b341d"],
  "passion-green-tea": ["#ffe477", "#ffc032", "#df7c23"],
  "yakult-green-tea": ["#fff6d7", "#f4e6ac", "#bcc675"],
  "orange-green-tea": ["#ffda6a", "#ff9c30", "#dc6320"],
};

const includedToppings: Record<string, string> = {
  "pearl-milk-tea": "pearl",
  "boba-milk-tea": "boba",
  "brown-sugar-boba-milk": "pearl",
  "pudding-milk-tea": "pudding",
  "grass-jelly-milk-tea": "grass-jelly",
};

const iceCounts: Record<string, number> = { "regular-ice": 11, "less-ice": 7, "light-ice": 4, "no-ice": 0, hot: 0 };

function paintCup(ctx: CanvasRenderingContext2D, order: Order) {
  const { width, height } = ctx.canvas;
  const id = order.drink?.id ?? "";
  const colors = blends[id] ?? blends["milk-tea"];
  const tea = ctx.createLinearGradient(0, 0, 0, height);
  tea.addColorStop(0, colors[0]);
  tea.addColorStop(0.56, colors[1]);
  tea.addColorStop(1, colors[2]);
  ctx.fillStyle = tea;
  ctx.fillRect(0, 0, width, height);

  if (id === "brown-sugar-boba-milk") {
    ctx.fillStyle = "rgba(130, 53, 12, .52)";
    for (let x = 0; x < width; x += 57) {
      const y = 60 + 128 * (1 + Math.sin(x));
      ctx.beginPath();
      ctx.moveTo(x, height);
      ctx.bezierCurveTo(x + 38, 375, x - 64, y - 10, x, y);
      ctx.bezierCurveTo(x + 38, y + 20, x - 4, 360, x + 61, height);
      ctx.fill();
    }
  }
  const shading = ctx.createLinearGradient(256, 0, 768, 0);
  shading.addColorStop(0, "rgba(63, 29, 13, .52)");
  shading.addColorStop(0.28, "rgba(63, 29, 13, .14)");
  shading.addColorStop(0.62, "rgba(255, 242, 197, .09)");
  shading.addColorStop(0.82, "rgba(255, 242, 197, .24)");
  shading.addColorStop(1, "rgba(70, 30, 12, .5)");
  ctx.fillStyle = shading;
  ctx.fillRect(0, 0, width, height);

  // Printed order sticker. The cylinder seam faces away from the player.
  ctx.fillStyle = "#fff4d7";
  ctx.beginPath();
  ctx.roundRect(368, 135, 288, 178, 32);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#344630";
  ctx.font = "900 43px system-ui, sans-serif";
  ctx.fillText(order.drink?.label ?? "", 512, 193, 255);
  ctx.fillStyle = "#874c2b";
  ctx.font = "bold 31px system-ui, sans-serif";
  ctx.fillText([order.size?.label, order.sweetness?.label, order.ice?.label].filter(Boolean).join(" · "), 512, 259, 248);

  ctx.fillStyle = "rgba(255,255,255,.35)";
  for (const x of [306, 693]) {
    ctx.beginPath();
    ctx.roundRect(x, 14, 15, 465, 8);
    ctx.fill();
  }
  if (order.ice?.id !== "hot") {
    for (let i = 0; i < 145; i++) {
      const x = (i * 389) % width;
      const y = (i * i * 37) % height;
      if (x > 360 && x < 664 && y > 126 && y < 322) continue;
      ctx.beginPath();
      ctx.ellipse(x, y, 2 + i % 4, 2 + i % 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function createDrinkPreview() {
  const group = new THREE.Group();
  group.name = "Served drink";
  const cup = new THREE.Group();
  group.add(cup);
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  // One transparent pass per layer, ordered back to front over the splat.
  const layers: Array<{ mesh: THREE.Mesh; opacity: number }> = [];
  function add<T extends THREE.Mesh>(mesh: T, y: number, layer: number) {
    mesh.position.y = y;
    mesh.renderOrder = layer;
    cup.add(mesh);
    const material = mesh.material as THREE.Material;
    material.transparent = true;
    material.depthWrite = false;
    layers.push({ mesh, opacity: material.opacity });
    return mesh;
  }

  function cylinder(top: number, bottom: number, height: number, y: number, color: number, layer: number, opacity = 1) {
    return add(new THREE.Mesh(
      new THREE.CylinderGeometry(top, bottom, height, 48),
      new THREE.MeshStandardMaterial({ color, roughness: 0.34, opacity }),
    ), y, layer);
  }

  add(new THREE.Mesh(
    new THREE.CylinderGeometry(0.134, 0.096, 0.394, 48, 1, true, -Math.PI),
    new THREE.MeshBasicMaterial({ map: texture }),
  ), -0.017, 70);
  const base = new THREE.Mesh(
    new THREE.TorusGeometry(0.094, 0.005, 8, 48),
    new THREE.MeshStandardMaterial({ color: 0xfff4d6, opacity: 0.78 }),
  );
  base.rotation.x = Math.PI / 2;
  add(base, -0.215, 69);
  const surface = cylinder(0.131, 0.13, 0.007, 0.15, 0xffebc2, 72);
  const foam = cylinder(0.133, 0.131, 0.03, 0.164, 0xfff2d9, 77);
  cylinder(0.142, 0.138, 0.018, 0.186, 0xfff2dc, 78, 0.78);
  cylinder(0.135, 0.14, 0.016, 0.202, 0x51715a, 79);
  cylinder(0.128, 0.133, 0.008, 0.214, 0xffefd3, 80, 0.83);
  const straw = cylinder(0.015, 0.015, 0.204, 0.315, 0xd96849, 81);
  straw.position.x = 0.056;
  straw.rotation.z = -0.17;
  const opening = cylinder(0.011, 0.011, 0.002, 0.416, 0x5c2e24, 82);
  opening.position.x = 0.073;
  opening.rotation.z = straw.rotation.z;

  // Distribute inclusions in rings just inside the tapered wall. Draw the
  // near half over the opaque tea, so distant pearls don't show through it.
  const transform = new THREE.Object3D();
  function pieces(shape: THREE.BufferGeometry, count: number, color: number, y: number, spacing: number, opacity = 0.94) {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.26, opacity });
    const batch = add(new THREE.InstancedMesh(shape, material, count), 0, 74);
    const columns = Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / columns);
      const angle = ((i % columns + row * 0.5) / columns - 0.5) * 2.65;
      const height = y + row * spacing + Math.sin(i * 17) * 0.006;
      const radius = 0.078 + (height + 0.2) * 0.09;
      transform.position.set(Math.sin(angle) * radius, height, Math.cos(angle) * radius);
      transform.rotation.set(i * 0.34, angle, Math.sin(i) * 0.28);
      transform.scale.setScalar(0.94 + Math.sin(i * 271) * 0.10);
      transform.updateMatrix();
      batch.setMatrixAt(i, transform.matrix);
    }
    return batch;
  }
  const ingredients: Record<string, THREE.InstancedMesh> = {
    pearl: pieces(new THREE.SphereGeometry(0.014, 12, 8), 16, 0x311918, -0.194, 0.031),
    boba: pieces(new THREE.SphereGeometry(0.018, 12, 8), 12, 0x241517, -0.19, 0.037),
    "mini-pearl": pieces(new THREE.SphereGeometry(0.009, 10, 7), 22, 0x311918, -0.201, 0.021),
    "taro-ball": pieces(new THREE.SphereGeometry(0.014, 12, 8), 14, 0xa276b6, -0.131, 0.028),
    agar: pieces(new THREE.SphereGeometry(0.01, 10, 7), 16, 0xece7bc, -0.129, 0.023),
    pudding: pieces(new THREE.BoxGeometry(0.027, 0.021, 0.019), 12, 0xffb733, -0.134, 0.029),
    "grass-jelly": pieces(new THREE.BoxGeometry(0.027, 0.02, 0.019), 12, 0x392120, -0.135, 0.029),
    "coconut-jelly": pieces(new THREE.BoxGeometry(0.02, 0.013, 0.017), 14, 0xfff1da, -0.137, 0.023),
    aiyu: pieces(new THREE.BoxGeometry(0.022, 0.017, 0.02), 14, 0xf7d56c, -0.14, 0.025),
  };
  const ice = pieces(new THREE.BoxGeometry(0.036, 0.03, 0.032), 11, 0xedfcff, 0.11, 0.034, 0.65);

  ice.material.emissive.setHex(0x7099aa);
  ice.material.emissiveIntensity = 0.68;

  let previousOpacity = 1;
  return {
    group,
    update(order: Order) {
      const id = order.drink?.id ?? "";
      paintCup(canvas.getContext("2d")!, order);
      texture.needsUpdate = true;
      cup.scale.set(1, order.size?.id === "large" ? 1.08 : 0.94, 1);
      const toppings = new Set(order.toppings.map((item) => item.id));
      if (includedToppings[id]) toppings.add(includedToppings[id]);
      for (const [key, batch] of Object.entries(ingredients)) batch.visible = toppings.has(key);
      foam.visible = toppings.has("milk-foam");
      ice.count = iceCounts[order.ice?.id ?? "less-ice"] ?? 7;
      ice.visible = ice.count > 0;
      surface.material.color.set((blends[id] ?? blends["milk-tea"])[0]);
    },
    setOpacity(amount: number) {
      if (previousOpacity === amount) return;
      previousOpacity = amount;
      for (const { mesh, opacity } of layers) (mesh.material as THREE.Material).opacity = opacity * amount;
    },
    dispose() {
      texture.dispose();
      for (const { mesh } of layers) {
        if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    },
  };
}
