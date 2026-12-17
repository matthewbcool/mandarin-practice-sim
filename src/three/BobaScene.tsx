import { useEffect, useRef } from "react";
import * as THREE from "three";
import { createDrinkPreview } from "./drink";
import { SparkRenderer, SplatMesh, type SparkRendererOptions } from "@sparkjsdev/spark";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRButton } from "three/examples/jsm/webxr/VRButton.js";
import { type KioskAction, type KioskLanguage, type KioskViewModel } from "../game/kiosk";
import type { GamePhase, MenuOption, Order, Receipt } from "../game/types";
import type { ScenarioDefinition } from "../scenarios/types";

export type FocusTarget = "cashier" | "line" | "kiosk" | "receipt" | "none";
export type SceneExperience = "cashier" | "kiosk";
export interface SceneLoadProgress {
  scenarioId: string;
  progress: number;
  status: string;
  ready: boolean;
}
export interface CashierPoseTuning {
  rootY: number;
  rootZ: number;
  scale: number;
  shoulderSpread: number;
  shoulderDrop: number;
  shoulderBack: number;
  upperArmDown: number;
  upperArmForward: number;
  upperArmTwist: number;
  elbowBend: number;
  elbowDrop: number;
  elbowBack: number;
  wristRelax: number;
  shoulderX: number;
  shoulderY: number;
  shoulderZ: number;
  elbowX: number;
  elbowY: number;
  elbowZ: number;
  shoulderRotX: number;
  shoulderRotY: number;
  shoulderRotZ: number;
  upperArmRotX: number;
  upperArmRotY: number;
  upperArmRotZ: number;
  elbowRotX: number;
  elbowRotY: number;
  elbowRotZ: number;
  wristRotZ: number;
}

interface BobaSceneProps {
  scenario: ScenarioDefinition;
  scenarioId: string;
  phase: GamePhase;
  experience: SceneExperience;
  listening: boolean;
  npcSpeaking: boolean;
  npcLine: string;
  playerSpeechLabel: string;
  playerSpeechText: string;
  pressure: number;
  currentOrder: Order;
  receipt?: Receipt;
  cashierPose: CashierPoseTuning;
  kioskOpen: boolean;
  kioskView: KioskViewModel;
  onFocusTargetChange: (target: FocusTarget) => void;
  onReceiptAdvance?: () => void;
  onKioskAction?: (action: KioskAction) => void;
  onCashierBreak?: () => void;
  loadingActive: boolean;
  loadingTitle: string;
  loadingStatus: string;
  loadingProgress: number;
  loadingReady: boolean;
  onLoadingEnter?: () => void;
  onSceneLoadProgress?: (progress: SceneLoadProgress) => void;
}

const CASHIER_POS: [number, number, number] = [0, 0.097, -2];
const CASHIER_SCALE = 0.99;
const RECEIPT_GAZE_FOCUS_SECONDS = 0.9;
type LoadStage = "world" | "cashier" | "collider" | "firstFrame";
const sceneLoadWeights: Record<LoadStage, number> = {
  world: 0.6,
  cashier: 0.15,
  collider: 0.1,
  firstFrame: 0.15,
};
export const DEFAULT_CASHIER_POSE: CashierPoseTuning = {
  rootY: 0,
  rootZ: 0,
  scale: CASHIER_SCALE,
  shoulderSpread: 0,
  shoulderDrop: 0,
  shoulderBack: 0,
  upperArmDown: 0,
  upperArmForward: 0,
  upperArmTwist: 0,
  elbowBend: 0,
  elbowDrop: 0,
  elbowBack: 0,
  wristRelax: 0,
  shoulderX: 0,
  shoulderY: 0,
  shoulderZ: 0,
  elbowX: 0,
  elbowY: 0,
  elbowZ: 0,
  shoulderRotX: 0,
  shoulderRotY: 0,
  shoulderRotZ: 0,
  upperArmRotX: 0,
  upperArmRotY: 0,
  upperArmRotZ: 1.57,
  elbowRotX: 0,
  elbowRotY: 0,
  elbowRotZ: 0,
  wristRotZ: 0,
};

export const COUNTER_CASHIER_POSE: CashierPoseTuning = {
  ...DEFAULT_CASHIER_POSE,
  rootY: 0.018,
  rootZ: 0.035,
  scale: 1.04,
  shoulderSpread: 0.062,
  shoulderDrop: 0.064,
  shoulderBack: 0.031,
  upperArmDown: 0.64,
  upperArmForward: -0.08,
  upperArmTwist: 0.08,
  elbowBend: 0.36,
  elbowDrop: -0.012,
  elbowBack: -0.04,
  wristRelax: 0.035,
};

export default function BobaScene(props: BobaSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return undefined;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x201714);

    const debug = getDebugParams();
    const initialScenario = propsRef.current.scenario;
    let disposed = false;
    let loadStatus = initialScenario.scene.loading.preparing;
    const loadStages: Record<LoadStage, number> = {
      world: 0,
      cashier: debug.bare ? 1 : 0,
      collider: debug.bare ? 1 : 0,
      firstFrame: 0,
    };
    const warmupTimers: number[] = [];
    const reportSceneLoad = () => {
      if (disposed) return;
      const progress = (Object.keys(sceneLoadWeights) as LoadStage[]).reduce((sum, stage) => {
        return sum + loadStages[stage] * sceneLoadWeights[stage];
      }, 0);
      const ready = progress >= 0.999;
      propsRef.current.onSceneLoadProgress?.({
        scenarioId: propsRef.current.scenarioId,
        progress: THREE.MathUtils.clamp(progress, 0, 1),
        status: ready ? "Ready" : loadStatus,
        ready,
      });
    };
    const setLoadStage = (stage: LoadStage, value: number, status?: string) => {
      if (disposed) return;
      const nextValue = THREE.MathUtils.clamp(value, 0, 1);
      const nextStatus = status ?? loadStatus;
      if (nextValue <= loadStages[stage] + 0.002 && nextStatus === loadStatus) return;
      loadStages[stage] = Math.max(loadStages[stage], nextValue);
      loadStatus = nextStatus;
      reportSceneLoad();
    };
    const warmStageTo = (stage: LoadStage, cap: number, status: string, durationMs: number) => {
      const start = performance.now();
      const timer = window.setInterval(() => {
        if (disposed || loadStages[stage] >= 1) {
          window.clearInterval(timer);
          return;
        }
        const elapsedRatio = THREE.MathUtils.clamp((performance.now() - start) / durationMs, 0, 1);
        const eased = 1 - (1 - elapsedRatio) * (1 - elapsedRatio);
        setLoadStage(stage, cap * eased, status);
      }, 180);
      warmupTimers.push(timer);
    };
    const progressFromEvent = (event: ProgressEvent<EventTarget>, cap: number, fallback: number) => {
      if (event.lengthComputable && event.total > 0) return Math.min(cap, event.loaded / event.total);
      return fallback;
    };
    reportSceneLoad();

    const camera = new THREE.PerspectiveCamera(debug.fov, mount.clientWidth / mount.clientHeight, 0.02, 80);
    camera.position.set(debug.camera[0], debug.camera[1], debug.camera[2]);

    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
    renderer.setPixelRatio(debug.pixelRatio);
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.xr.enabled = !debug.noXr;
    if (!debug.noXr) renderer.xr.setFramebufferScaleFactor(debug.xrFramebufferScale);
    mount.appendChild(renderer.domElement);

    const vrButton = debug.noXr ? undefined : VRButton.createButton(renderer);
    vrButton?.classList.add("vr-button");
    if (vrButton) document.body.appendChild(vrButton);

    const lookControls = createFirstPersonLookControls(camera, renderer.domElement, new THREE.Vector3(...debug.target));

    const hemi = new THREE.HemisphereLight(0xfff6df, 0x443022, 1.75);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffe2b8, 2.2);
    key.position.set(1.5, 3.5, 1.5);
    scene.add(key);

    const sparkOptions: SparkRendererOptions = {
      renderer,
      enableLod: debug.lodEnabled,
      lodRenderScale: debug.lodRenderScale,
      maxStdDev: debug.sparkMaxStdDev,
    };
    if (debug.lodSplatCount) sparkOptions.lodSplatCount = debug.lodSplatCount;
    const spark = new SparkRenderer(sparkOptions);
    spark.frustumCulled = false;
    scene.add(spark);

    const splat = debug.simpleSplat
      ? new SplatMesh({})
      : new SplatMesh({
          url: initialScenario.scene.assets.worldUrl,
          lod: debug.lodEnabled,
          enableLod: debug.lodEnabled,
          lodScale: debug.splatLodScale,
          onProgress: (event) => setLoadStage("world", progressFromEvent(event, 0.94, 0.4), initialScenario.scene.loading.world),
          onLoad: () => setLoadStage("world", 0.97, initialScenario.scene.loading.initializingWorld),
        });
    if (debug.flipSplat) splat.quaternion.set(1, 0, 0, 0);
    splat.position.set(debug.splat[0], debug.splat[1], debug.splat[2]);
    splat.scale.setScalar(debug.splatScale);
    splat.frustumCulled = false;
    if (debug.simpleSplat) {
      const center = new THREE.Vector3();
      const scales = new THREE.Vector3(0.08, 0.08, 0.08);
      const quat = new THREE.Quaternion(0, 0, 0, 1);
      const color = new THREE.Color(1, 0.1, 0.05);
      for (let index = 0; index < 800; index += 1) {
        center.set((Math.random() - 0.5) * 1.2, 1.45 + (Math.random() - 0.5) * 0.7, -1.2 + (Math.random() - 0.5) * 0.3);
        splat.pushSplat(center, scales, quat, 1, color);
      }
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial({ color: 0xffd58d }));
      box.position.set(0, 1.45, -1.4);
      scene.add(box);
      setLoadStage("world", 1, initialScenario.scene.loading.worldReady);
    } else {
      warmStageTo("world", 0.92, initialScenario.scene.loading.world, 12000);
      void splat.initialized
        .then(() => setLoadStage("world", 1, initialScenario.scene.loading.worldReady))
        .catch((error) => {
          console.warn("World splat failed to initialize.", error);
          setLoadStage("world", 1, initialScenario.scene.loading.fallbackScene);
        });
    }
    scene.add(splat);

    const focusObjects: THREE.Object3D[] = [];
    const pressureBubbles: THREE.Sprite[] = [];
    const animatedCharacters: THREE.Object3D[] = [];
    let cashierRoot: THREE.Object3D | undefined;
    let lastPose: CashierPoseTuning | undefined;
    let cashierDefaultRotationY = 0;
    let cashierBlink: CashierBlinkController | undefined;
    let lastFocusTarget: FocusTarget = "none";

    const menuGroup = createMenuBoards(initialScenario);
    menuGroup.position.set(0.13, 1.915, -2.08);
    if (!debug.bare) scene.add(menuGroup);

    const preview = createDrinkPreview();
    const drink = preview.group;
    drink.position.set(0.58, 0.86, -0.88);
    drink.visible = false;
    scene.add(drink);

    const receiptDisplay = createReceiptDisplay(initialScenario);
    scene.add(receiptDisplay.group);

    const kiosk = createKioskTablet(initialScenario);
    scene.add(kiosk.group);

    const confetti = createConfettiBurst();
    scene.add(confetti.group);

    const exclamation = createTextSprite("！");
    exclamation.position.set(0, 1.72, -1.42);
    exclamation.visible = false;
    scene.add(exclamation);

    const npcBubble = createDynamicPanelSprite({
      width: 1024,
      height: 260,
      title: "店員",
      accent: "#b8c98f",
      background: "rgba(48, 45, 24, 0.84)",
      textColor: "#fff5d8",
      titleFont: "800 34px system-ui, sans-serif",
      bodyFont: "850 54px system-ui, sans-serif",
      bodyTop: 96,
      lineHeight: 62,
      maxLines: 2,
    });
    npcBubble.sprite.position.set(-0.32, 1.1, -0.94);
    npcBubble.sprite.scale.set(0.54, 0.14, 1);
    npcBubble.sprite.visible = false;
    scene.add(npcBubble.sprite);

    const orderPanel = createDynamicPanelSprite({
      width: 760,
      height: 230,
      title: "目前聽到",
      accent: "#9fb88f",
      background: "rgba(48, 45, 24, 0.74)",
      textColor: "#fff5d8",
      titleFont: "800 30px system-ui, sans-serif",
      bodyFont: "850 43px system-ui, sans-serif",
      bodyTop: 90,
      lineHeight: 50,
      maxLines: 2,
    });
    orderPanel.sprite.position.set(0.56, 0.98, -0.72);
    orderPanel.sprite.scale.set(0.31, 0.095, 1);
    orderPanel.sprite.visible = false;
    scene.add(orderPanel.sprite);

    const pressurePanel = createDynamicPanelSprite({
      width: 600,
      height: 190,
      title: "後方",
      accent: "#bd7659",
      background: "rgba(48, 45, 24, 0.7)",
      textColor: "#fff5d8",
      titleFont: "800 28px system-ui, sans-serif",
      bodyFont: "850 40px system-ui, sans-serif",
      bodyTop: 82,
      lineHeight: 46,
      maxLines: 1,
    });
    pressurePanel.sprite.position.set(-0.56, 0.98, -0.72);
    pressurePanel.sprite.scale.set(0.26, 0.082, 1);
    pressurePanel.sprite.visible = false;
    scene.add(pressurePanel.sprite);

    const speechPanel = createDynamicPanelSprite({
      width: 900,
      height: 190,
      title: "玩家語音",
      accent: "#f1e7c8",
      background: "rgba(48, 45, 24, 0.72)",
      textColor: "#fff5d8",
      titleFont: "800 28px system-ui, sans-serif",
      bodyFont: "850 42px system-ui, sans-serif",
      bodyTop: 82,
      lineHeight: 48,
      maxLines: 2,
    });
    speechPanel.sprite.position.set(0, 0.72, -0.72);
    speechPanel.sprite.scale.set(0.44, 0.093, 1);
    speechPanel.sprite.visible = false;
    scene.add(speechPanel.sprite);

    const loadingPanel = createLoadingPanelSprite(initialScenario);
    loadingPanel.sprite.visible = false;
    scene.add(loadingPanel.sprite);

    const loader = new GLTFLoader();
    if (!debug.bare) {
      warmStageTo("cashier", 0.82, initialScenario.scene.loading.cashier, 7000);
      loader.load(
        initialScenario.scene.assets.cashierUrl,
        (gltf) => {
          if (disposed) return;
          cashierRoot = gltf.scene;
          cashierRoot.name = "cashier";
          applyCashierRootPose(cashierRoot, propsRef.current.cashierPose);
          cashierRoot.rotation.y = 0;
          cashierDefaultRotationY = cashierRoot.rotation.y;
          cashierRoot.traverse((child) => {
            child.userData.focusTarget = "cashier";
            if ((child as THREE.Mesh).isMesh) {
              focusObjects.push(child);
              const material = (child as THREE.Mesh).material;
              if (Array.isArray(material)) material.forEach(softenMaterial);
              else softenMaterial(material);
            }
          });
          lastPose = propsRef.current.cashierPose;
          poseCashierAvatar(cashierRoot, lastPose);
          cashierBlink = createCashierBlinkController(cashierRoot);
          scene.add(cashierRoot);
          animatedCharacters.push(cashierRoot);
          setLoadStage("cashier", 1, initialScenario.scene.loading.cashierReady);
        },
        (event) => setLoadStage("cashier", progressFromEvent(event, 0.9, 0.5), initialScenario.scene.loading.cashier),
        (error) => {
          if (disposed) return;
          console.warn("Cashier avatar failed to load; using fallback.", error);
          cashierRoot = createFallbackCharacter(0xffc3a5);
          applyCashierRootPose(cashierRoot, propsRef.current.cashierPose);
          cashierRoot.rotation.y = Math.PI;
          cashierDefaultRotationY = cashierRoot.rotation.y;
          cashierRoot.userData.focusTarget = "cashier";
          focusObjects.push(cashierRoot);
          scene.add(cashierRoot);
          animatedCharacters.push(cashierRoot);
          setLoadStage("cashier", 1, initialScenario.scene.loading.cashierReady);
        },
      );
    }

    if (!debug.bare && debug.gltfCharacters) loader.load(
      initialScenario.scene.assets.customerUrl,
      (gltf) => {
        const spots = [
          [-0.65, 0.02, 1.25, 0.15],
          [0.08, 0.02, 1.75, -0.08],
          [0.72, 0.02, 1.32, -0.22],
        ] as const;
        spots.forEach(([x, y, z, rot], index) => {
          const customer = gltf.scene.clone(true);
          customer.position.set(x, y, z);
          customer.rotation.y = rot;
          customer.scale.setScalar(index === 1 ? 0.74 : 0.68);
          customer.userData.focusTarget = "line";
          customer.traverse((child) => {
            child.userData.focusTarget = "line";
            if ((child as THREE.Mesh).isMesh) focusObjects.push(child);
          });
          scene.add(customer);
          animatedCharacters.push(customer);

          const bubble = createTextSprite(index === 0 ? "快一點啦..." : index === 1 ? "還沒好嗎？" : "嗯...");
          bubble.position.set(x, 1.95, z - 0.18);
          bubble.scale.setScalar(0.48);
          pressureBubbles.push(bubble);
          scene.add(bubble);
        });
      },
      undefined,
      () => {
        [-0.65, 0.08, 0.72].forEach((x, index) => {
          const customer = createFallbackCharacter(0x9cc6ff);
          customer.position.set(x, 0.02, index === 1 ? 1.75 : 1.25);
          customer.userData.focusTarget = "line";
          focusObjects.push(customer);
          scene.add(customer);
          animatedCharacters.push(customer);
        });
      },
    );

    if (!debug.bare && !debug.gltfCharacters) {
      [
        [-0.65, 0.02, 1.25, 0.15],
        [0.08, 0.02, 1.75, -0.08],
        [0.72, 0.02, 1.32, -0.22],
      ].forEach(([x, y, z, rot], index) => {
        const customer = createFallbackCharacter(index === 1 ? 0xd4b3ff : 0x9cc6ff);
        customer.position.set(x, y, z);
        customer.rotation.y = rot;
        customer.scale.setScalar(index === 1 ? 0.86 : 0.78);
        customer.userData.focusTarget = "line";
        customer.traverse((child) => {
          child.userData.focusTarget = "line";
          if ((child as THREE.Mesh).isMesh) focusObjects.push(child);
        });
        scene.add(customer);
        animatedCharacters.push(customer);

        const bubble = createTextSprite(index === 0 ? "快一點啦..." : index === 1 ? "還沒好嗎？" : "嗯...");
        bubble.position.set(x, 1.95, z - 0.18);
        bubble.scale.setScalar(0.48);
        bubble.visible = false;
        pressureBubbles.push(bubble);
        scene.add(bubble);
      });
    }

    if (!debug.bare) {
      warmStageTo("collider", 0.76, initialScenario.scene.loading.movement, 5000);
      loader.load(
        initialScenario.scene.assets.colliderUrl,
        (gltf) => {
          if (disposed) return;
          gltf.scene.visible = false;
          gltf.scene.name = "world-collider";
          scene.add(gltf.scene);
          setLoadStage("collider", 1, initialScenario.scene.loading.movementReady);
        },
        (event) => setLoadStage("collider", progressFromEvent(event, 0.9, 0.5), initialScenario.scene.loading.movement),
        (error) => {
          console.warn("World collider failed to load; continuing without collider.", error);
          setLoadStage("collider", 1, initialScenario.scene.loading.movementReady);
        },
      );
    }

    const raycaster = new THREE.Raycaster();
    const center = new THREE.Vector2(0, 0);
    const clock = new THREE.Clock();
    let lastNpcText = "";
    let lastPanelOrder: Order | undefined;
    let lastOrderTitle = "";
    let lastPressureText = "";
    let lastSpeechText = "";
    let lastSpeechTitle = "";
    let lastReceiptId = "";
    let lastDrinkOrder: Order | undefined;
    let servingStartedAt = 0;
    let receiptStartedAt = 0;
    let lastGazeAt = -Infinity;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let wasCelebrating = false;
    let receiptFocused = false;
    let receiptGazeStartedAt = -1;
    let receiptFocusAmount = 0;
    const counterDrinkPosition = new THREE.Vector3(0.58, 0.86, -0.88);
    const celebrationDrinkPosition = new THREE.Vector3(0, 1.31, -0.94);
    const receiptDrinkPosition = new THREE.Vector3();
    const receiptSidePosition = new THREE.Vector3(0.3, 1.39, -0.86);
    const receiptFocusedPosition = new THREE.Vector3();
    const receiptForward = new THREE.Vector3();
    const receiptSideQuaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.16, 0.018));
    const homeCameraPosition = new THREE.Vector3(debug.camera[0], debug.camera[1], debug.camera[2]);
    const homeTarget = new THREE.Vector3(...debug.target);
    const kioskCameraPosition = new THREE.Vector3(0.08, 1.4, -0.42);
    const kioskCameraTarget = new THREE.Vector3(0.12, 1.42, -1.22);
    const xrControllerRayOrigin = new THREE.Vector3();
    const xrControllerRayDirection = new THREE.Vector3();
    const xrControllerMatrix = new THREE.Matrix4();
    const loadingPanelForward = new THREE.Vector3();
    const loadingPanelPosition = new THREE.Vector3();
    let wasKioskOpen = false;
    let lastKioskView: KioskViewModel | undefined;
    let lastKioskOpen = false;
    let lastLoadingPanelKey = "";
    let firstSceneFrameSettled = false;

    const onResize = () => {
      const width = mount.clientWidth;
      const height = mount.clientHeight;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    window.addEventListener("resize", onResize);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && propsRef.current.experience === "kiosk" && propsRef.current.kioskOpen) {
        event.preventDefault();
        propsRef.current.onKioskAction?.({ type: "close" });
        return;
      }
      if (event.key.toLowerCase() === "r") {
        camera.position.set(debug.camera[0], debug.camera[1], debug.camera[2]);
        lookControls.reset(new THREE.Vector3(...debug.target));
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const pointer = new THREE.Vector2();
    let pointerDownX = 0;
    let pointerDownY = 0;
    const pickFocus = () => {
      if (receiptDisplay.group.visible) return raycaster.intersectObject(receiptDisplay.hitArea, false)[0];
      if (kiosk.group.visible) {
        const hit = raycaster.intersectObject(kiosk.hitArea, false)[0];
        if (hit || propsRef.current.kioskOpen) return hit;
      }
      return raycaster.intersectObjects(focusObjects, true)[0];
    };
    const handleSelectionFromRaycaster = () => {
      const state = propsRef.current;
      if (state.loadingActive) {
        if (state.loadingReady) state.onLoadingEnter?.();
        return;
      }
      const receiptVisible = state.phase === "receipt" && Boolean(state.receipt);
      const hit = pickFocus();
      const focus = (hit?.object.userData.focusTarget as FocusTarget | undefined) ?? "none";

      if (state.experience === "kiosk") {
        if (state.phase === "serving") return;
        if (focus === "kiosk" && hit) {
          if (!state.kioskOpen) {
            state.onKioskAction?.({ type: "open" });
            return;
          }
          if (hit.object.userData.kioskScreen) {
            const action = kioskButtonFromHit(kiosk, hit)?.action;
            if (action) state.onKioskAction?.(action);
          }
          return;
        }
        if (focus === "cashier") {
          state.onCashierBreak?.();
          return;
        }
      }

      if (receiptVisible && focus === "receipt") {
        if (!receiptFocused) {
          receiptFocused = true;
          return;
        }
        state.onReceiptAdvance?.();
      }
    };

    const setPointerRay = (event: PointerEvent) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - bounds.left) / bounds.width) * 2 - 1, 1 - ((event.clientY - bounds.top) / bounds.height) * 2);
      raycaster.setFromCamera(pointer, camera);
    };
    const clearHover = () => {
      renderer.domElement.style.cursor = "";
      kiosk.highlight(undefined);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.buttons || propsRef.current.loadingActive) return;
      if (!kiosk.group.visible && !receiptDisplay.group.visible) return;
      setPointerRay(event);
      const tabletHit = kiosk.group.visible && raycaster.intersectObject(kiosk.hitArea, false)[0];
      const receiptHit = receiptDisplay.group.visible && raycaster.intersectObject(receiptDisplay.hitArea, false)[0];
      const button = tabletHit && propsRef.current.kioskOpen ? kioskButtonFromHit(kiosk, tabletHit) : undefined;
      kiosk.highlight(button);
      const interactive = receiptHit || button || (tabletHit && !propsRef.current.kioskOpen);
      renderer.domElement.style.cursor = interactive ? "pointer" : propsRef.current.kioskOpen ? "default" : "";
    };
    const onPointerDown = (event: PointerEvent) => {
      clearHover();
      pointerDownX = event.clientX;
      pointerDownY = event.clientY;
    };
    const onPointerUp = (event: PointerEvent) => {
      const distance = Math.hypot(event.clientX - pointerDownX, event.clientY - pointerDownY);
      if (distance > 10 || !event.isPrimary || event.button !== 0) return;
      setPointerRay(event);
      handleSelectionFromRaycaster();
    };
    const selectFromController = (controller: THREE.Object3D) => {
      xrControllerMatrix.identity().extractRotation(controller.matrixWorld);
      xrControllerRayOrigin.setFromMatrixPosition(controller.matrixWorld);
      xrControllerRayDirection.set(0, 0, -1).applyMatrix4(xrControllerMatrix);
      raycaster.set(xrControllerRayOrigin, xrControllerRayDirection);
      handleSelectionFromRaycaster();
    };
    const controllers = debug.noXr ? [] : [renderer.xr.getController(0), renderer.xr.getController(1)];
    const controllerSelectHandlers: Array<{ controller: ReturnType<typeof renderer.xr.getController>; handler: () => void }> = [];
    controllers.forEach((controller) => {
      const handler = () => selectFromController(controller);
      controllerSelectHandlers.push({ controller, handler });
      controller.add(createControllerRay());
      controller.addEventListener("selectend", handler);
      scene.add(controller);
    });
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerleave", clearHover);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    renderer.setAnimationLoop(() => {
      const delta = clock.getDelta();
      const elapsed = clock.elapsedTime;
      const reducedMotion = motion.matches;
      const state = propsRef.current;
      const kioskMode = state.experience === "kiosk";
      const receiptVisible = state.phase === "receipt" && Boolean(state.receipt);
      const kioskReceiptOrder = kioskMode ? state.kioskView.receipt?.items[0]?.order : undefined;
      const kioskReceiptVisible = Boolean(kioskReceiptOrder);
      const presentingXr = renderer.xr.isPresenting;
      const loadingActive = state.loadingActive;
      const narrow = !presentingXr && camera.aspect < 1;
      receiptDisplay.hitArea.visible = receiptVisible && !loadingActive;
      kiosk.group.visible = kioskMode && state.phase !== "serving";
      // Fit the tablet on narrow phones as well as desktop. Keep its physical size in XR.
      kiosk.group.scale.setScalar(presentingXr ? 0.72 : Math.min(0.72, camera.aspect * 0.63));
      kiosk.hitArea.visible = kiosk.group.visible && !loadingActive;
      const tabletX = narrow ? 0 : 0.12;
      kiosk.group.position.x = tabletX;
      kiosk.group.position.y = narrow && kioskReceiptVisible && !state.kioskOpen ? 1.64 : 1.42;
      kioskCameraTarget.x = tabletX;
      kioskCameraPosition.x = narrow ? 0 : 0.08;
      if (kioskMode && (state.kioskView !== lastKioskView || state.kioskOpen !== lastKioskOpen)) {
        clearHover();
        lastKioskView = state.kioskView;
        lastKioskOpen = state.kioskOpen;
        kiosk.update(state.kioskView, state.kioskOpen, state.scenario);
      }

      loadingPanel.sprite.visible = loadingActive && presentingXr;
      if (loadingPanel.sprite.visible) {
        const panelKey = `${state.loadingTitle}|${state.loadingStatus}|${state.loadingProgress}|${state.loadingReady}`;
        if (panelKey !== lastLoadingPanelKey) {
          lastLoadingPanelKey = panelKey;
          loadingPanel.update(state.loadingTitle, state.loadingStatus, state.loadingProgress, state.loadingReady);
        }
        const viewCamera = renderer.xr.getCamera();
        viewCamera.updateMatrixWorld();
        viewCamera.getWorldDirection(loadingPanelForward);
        loadingPanelPosition.setFromMatrixPosition(viewCamera.matrixWorld).addScaledVector(loadingPanelForward, 1.45);
        loadingPanelPosition.y -= 0.08;
        loadingPanel.sprite.position.copy(loadingPanelPosition);
        loadingPanel.sprite.scale.set(0.9, 0.45, 1);
      }

      if (presentingXr) {
        lookControls.setEnabled(false);
        wasKioskOpen = false;
      } else if (kioskMode && state.kioskOpen) {
        lookControls.setEnabled(false);
        camera.position.lerp(kioskCameraPosition, reducedMotion ? 1 : 1 - Math.exp(-11 * delta));
        camera.fov = reducedMotion ? 52 : THREE.MathUtils.damp(camera.fov, 52, 8, delta);
        camera.updateProjectionMatrix();
        camera.lookAt(kioskCameraTarget);
        wasKioskOpen = true;
      } else {
        if (wasKioskOpen) {
          lookControls.reset(homeTarget);
          wasKioskOpen = false;
        }
        lookControls.setEnabled(true);
        if (kioskMode) camera.position.lerp(homeCameraPosition, reducedMotion ? 1 : 1 - Math.exp(-8 * delta));
        if (Math.abs(camera.fov - debug.fov) > 0.001) {
          camera.fov = reducedMotion ? debug.fov : THREE.MathUtils.damp(camera.fov, debug.fov, 8, delta);
          camera.updateProjectionMatrix();
        }
        lookControls.update(delta);
      }

      // Gaze tolerates a short sampling interval. Clicks and controller selections always raycast immediately.
      if (elapsed - lastGazeAt >= 1 / 24) {
        lastGazeAt = elapsed;
        camera.updateMatrixWorld();
        raycaster.setFromCamera(center, camera);
        const hit = loadingActive ? undefined : pickFocus();
        const focus = (hit?.object.userData.focusTarget as FocusTarget | undefined) ?? "none";
        if (focus !== lastFocusTarget) {
          lastFocusTarget = focus;
          state.onFocusTargetChange(focus);
        }
      }
      const target = lastFocusTarget;

      const receiptId = receiptVisible ? state.receipt?.id ?? "" : "";
      if (receiptId !== lastReceiptId) {
        clearHover();
        lastReceiptId = receiptId;
        receiptStartedAt = elapsed;
        receiptFocused = receiptVisible && narrow;
        receiptGazeStartedAt = -1;
        receiptFocusAmount = Number(receiptFocused);
        if (receiptVisible && state.receipt) receiptDisplay.update(state.receipt, state.scenario);
      }
      if (!receiptVisible) {
        receiptFocused = false;
        receiptGazeStartedAt = -1;
      } else if (narrow) {
        receiptFocused = true;
      } else if (!receiptFocused && target === "receipt") {
        if (receiptGazeStartedAt < 0) receiptGazeStartedAt = elapsed;
        if (elapsed - receiptGazeStartedAt >= RECEIPT_GAZE_FOCUS_SECONDS) {
          receiptFocused = true;
        }
      } else if (target !== "receipt") {
        receiptGazeStartedAt = -1;
      }
      receiptFocusAmount = reducedMotion ? Number(receiptFocused) : THREE.MathUtils.damp(receiptFocusAmount, Number(receiptFocused), 8, delta);

      if (cashierRoot) {
        const speakingBob = state.npcSpeaking ? Math.sin(elapsed * 18) * 0.012 : Math.sin(elapsed * 2.3) * 0.006;
        applyCashierRootPose(cashierRoot, state.cashierPose, speakingBob);
        if (state.experience === "kiosk") {
          cashierRoot.position.x -= 0.68;
          cashierRoot.position.z += 0.24;
          cashierRoot.rotation.y = -0.28;
          cashierRoot.rotation.z = Math.sin(elapsed * 1.1) * 0.007;
        } else {
          cashierRoot.rotation.y = cashierDefaultRotationY;
          cashierRoot.rotation.z = Math.sin(elapsed * 1.4) * 0.012;
        }
        if (lastPose !== state.cashierPose) {
          lastPose = state.cashierPose;
          poseCashierAvatar(cashierRoot, lastPose);
        }
        cashierBlink?.update(elapsed);
      }

      animatedCharacters.forEach((character, index) => {
        if (character === cashierRoot) return;
        character.position.y = 0.02 + Math.sin(elapsed * 1.5 + index) * 0.006;
        character.rotation.z = Math.sin(elapsed * 1.2 + index) * 0.01;
      });

      exclamation.visible = !loadingActive && state.experience === "cashier" && target === "cashier" && state.listening;
      exclamation.scale.setScalar(0.34 + Math.sin(elapsed * 7) * 0.03);
      const celebrating = state.phase === "serving";
      if (celebrating && !wasCelebrating) {
        servingStartedAt = elapsed;
        if (!reducedMotion) confetti.start(elapsed);
      }
      wasCelebrating = celebrating;
      confetti.update(elapsed, reducedMotion || !celebrating);

      const showDrink = celebrating || receiptVisible || (kioskReceiptVisible && !state.kioskOpen);
      drink.visible = !loadingActive && showDrink && receiptFocusAmount < 0.99;
      if (drink.visible) {
        const order = kioskReceiptOrder ?? state.receipt?.recognized ?? state.currentOrder;
        if (order !== lastDrinkOrder) {
          lastDrinkOrder = order;
          preview.update(order);
        }
        const age = elapsed - servingStartedAt;
        if (celebrating) {
          const t = reducedMotion ? 1 : THREE.MathUtils.smoothstep(age, 0, 0.78);
          drink.position.lerpVectors(counterDrinkPosition, celebrationDrinkPosition, t);
          drink.position.y += Math.sin(t * Math.PI) * 0.13;
          drink.rotation.set(0, (1 - t) * -0.65, Math.sin(t * Math.PI) * -0.09);
          drink.scale.setScalar(0.74 + t * 0.46);
          preview.setOpacity(t);
        } else {
          // Leave the tablet usable when the kiosk receipt is available.
          receiptDrinkPosition.set(kioskMode ? -0.42 : -0.22, 1.29, -0.93);
          if (narrow && kioskMode) receiptDrinkPosition.set(0, 1.19, -1.02);
          const settle = reducedMotion ? 1 : 1 - Math.exp(-8 * delta);
          drink.position.lerp(receiptDrinkPosition, settle);
          drink.scale.setScalar(THREE.MathUtils.lerp(drink.scale.x, narrow ? 0.65 : 1, settle));
          drink.rotation.set(0, reducedMotion ? 0 : Math.sin(age * 1.6) * 0.08, 0);
          preview.setOpacity(1 - receiptFocusAmount);
        }
      }

      receiptDisplay.group.visible = receiptVisible && !loadingActive;
      if (receiptDisplay.group.visible) {
        const age = elapsed - receiptStartedAt;
        const entry = reducedMotion ? 1 : THREE.MathUtils.smootherstep(age, 0, 0.45);
        const focusAmount = narrow ? 1 : receiptFocusAmount;
        camera.getWorldDirection(receiptForward);
        receiptFocusedPosition.copy(camera.position).addScaledVector(receiptForward, 0.82);
        receiptDisplay.group.position.lerpVectors(receiptSidePosition, receiptFocusedPosition, focusAmount);
        receiptDisplay.group.position.y -= (1 - entry) * 0.19;
        const gazeProgress = !receiptFocused && target === "receipt" && receiptGazeStartedAt >= 0
          ? THREE.MathUtils.clamp((elapsed - receiptGazeStartedAt) / RECEIPT_GAZE_FOCUS_SECONDS, 0, 1) : 0;
        const focusScale = narrow ? Math.min(1.1, camera.aspect * 1.84) : 1.12;
        const scale = THREE.MathUtils.lerp(0.94, focusScale, focusAmount);
        receiptDisplay.group.scale.setScalar(scale * (0.88 + entry * 0.12) + gazeProgress * 0.025);
        receiptDisplay.group.quaternion.slerpQuaternions(receiptSideQuaternion, camera.quaternion, focusAmount);
        receiptDisplay.setOpacity(entry);
        receiptDisplay.animateScore(reducedMotion ? 1 : THREE.MathUtils.clamp((age - 0.22) / 1.05, 0, 1));
      }

      const showCashierPanels = !loadingActive && state.experience === "cashier" && ["ordering", "confirming", "paying", "serving"].includes(state.phase);
      const showKioskSubtitle = !loadingActive && kioskMode && state.phase === "kiosk" && (!narrow || !kioskReceiptVisible) && (presentingXr || !state.kioskOpen);
      npcBubble.sprite.visible = showCashierPanels && Boolean(state.npcLine);
      if (npcBubble.sprite.visible && state.npcLine !== lastNpcText) {
        lastNpcText = state.npcLine;
        npcBubble.update(state.npcLine);
      }

      const orderTitle = state.phase === "confirming" ? "確認中" : "目前聽到";
      orderPanel.sprite.visible = showCashierPanels && state.phase !== "serving" && state.scenario.task.hasOrderContent(state.currentOrder);
      if (orderPanel.sprite.visible && (state.currentOrder !== lastPanelOrder || orderTitle !== lastOrderTitle)) {
        lastPanelOrder = state.currentOrder;
        lastOrderTitle = orderTitle;
        orderPanel.update(state.scenario.task.describeOrder(state.currentOrder), orderTitle);
      }

      const pressureText = `耐心 ${Math.max(0, 100 - state.pressure)}%`;
      pressurePanel.sprite.visible = showCashierPanels && state.pressure > 14;
      if (pressurePanel.sprite.visible && pressureText !== lastPressureText) {
        lastPressureText = pressureText;
        pressurePanel.update(pressureText);
      }

      const speechText = state.playerSpeechText || (state.listening ? state.scenario.copy.lines.listeningFeedback : "");
      const speechTitle = state.listening ? "正在聽" : state.playerSpeechLabel || "聽到";
      speechPanel.sprite.visible = ((showCashierPanels && state.phase !== "serving") || showKioskSubtitle) && Boolean(speechText);
      if (speechPanel.sprite.visible && (speechText !== lastSpeechText || speechTitle !== lastSpeechTitle)) {
        lastSpeechText = speechText;
        lastSpeechTitle = speechTitle;
        speechPanel.update(speechText, speechTitle);
      }

      for (const bubble of pressureBubbles) {
        bubble.visible = state.phase === "confirming" || state.phase === "paying";
      }

      renderer.render(scene, camera);
      if (!firstSceneFrameSettled && loadStages.world >= 1 && loadStages.cashier >= 1 && loadStages.collider >= 1) {
        firstSceneFrameSettled = true;
        setLoadStage("firstFrame", 1, state.scenario.scene.loading.ready);
      }
    });

    (window as typeof window & { __bobaScene?: unknown }).__bobaScene = {
      scene,
      camera,
      controls: lookControls,
      splat,
      renderer,
      spark,
      menuGroup,
    };

    return () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      warmupTimers.forEach((timer) => window.clearInterval(timer));
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerleave", clearHover);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      controllerSelectHandlers.forEach(({ controller, handler }) => {
        controller.removeEventListener("selectend", handler);
        controller.traverse((object) => {
          const mesh = object as THREE.Mesh | THREE.Line;
          mesh.geometry?.dispose();
          const material = mesh.material;
          if (Array.isArray(material)) material.forEach((item) => item.dispose());
          else material?.dispose?.();
        });
        scene.remove(controller);
      });
      lookControls.dispose();
      preview.dispose();
      confetti.dispose();
      receiptDisplay.dispose();
      kiosk.dispose();
      loadingPanel.dispose();
      renderer.dispose();
      vrButton?.remove();
      mount.removeChild(renderer.domElement);
      delete (window as typeof window & { __bobaScene?: unknown }).__bobaScene;
    };
  }, []);

  return <div ref={mountRef} className="scene-canvas" />;
}

interface KioskButton {
  x: number;
  y: number;
  width: number;
  height: number;
  action: KioskAction;
}

interface KioskTablet {
  group: THREE.Group;
  screenMesh: THREE.Mesh;
  hitArea: THREE.Mesh;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  buttons: KioskButton[];
  highlight: (button?: KioskButton) => void;
  update: (view: KioskViewModel, open: boolean, scenario: ScenarioDefinition) => void;
  dispose: () => void;
}

const kioskScreenWidth = 0.98;
const kioskScreenHeight = 0.62;

function createKioskTablet(scenario: ScenarioDefinition): KioskTablet {
  const group = new THREE.Group();
  group.position.set(0.12, 1.42, -1.22);
  group.rotation.x = -0.08;
  group.scale.setScalar(0.72);
  group.userData.focusTarget = "kiosk";

  const frameMaterial = new THREE.MeshStandardMaterial({
    color: 0x262119,
    roughness: 0.72,
    metalness: 0.18,
  });
  const trimMaterial = new THREE.MeshStandardMaterial({
    color: 0x9fb88f,
    roughness: 0.66,
    metalness: 0.06,
  });
  const standMaterial = new THREE.MeshStandardMaterial({
    color: 0x574331,
    roughness: 0.76,
    metalness: 0.08,
  });

  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.72, 0.05), frameMaterial);
  frame.userData.focusTarget = "kiosk";
  group.add(frame);

  const trim = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.78, 0.018), trimMaterial);
  trim.position.z = -0.018;
  trim.userData.focusTarget = "kiosk";
  group.add(trim);

  const stand = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.17, 0.08), standMaterial);
  stand.position.set(0, -0.44, -0.02);
  stand.rotation.x = 0.16;
  stand.userData.focusTarget = "kiosk";
  group.add(stand);

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 0.24), standMaterial);
  base.position.set(0, -0.56, 0.02);
  base.userData.focusTarget = "kiosk";
  group.add(base);

  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 720;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  const screenMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(kioskScreenWidth, kioskScreenHeight),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
  );
  screenMesh.position.z = 0.033;
  screenMesh.userData.focusTarget = "kiosk";
  screenMesh.userData.kioskScreen = true;
  group.add(screenMesh);

  const hitArea = new THREE.Mesh(
    new THREE.PlaneGeometry(1.02, 0.66),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.001,
      depthWrite: false,
    }),
  );
  hitArea.position.z = 0.041;
  hitArea.userData.focusTarget = "kiosk";
  hitArea.userData.kioskScreen = true;
  group.add(hitArea);

  const hover = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0x64884a, opacity: 0.24, transparent: true, depthWrite: false }),
  );
  hover.visible = false;
  group.add(hover);
  const tablet: KioskTablet = {
    group,
    screenMesh,
    hitArea,
    canvas,
    texture,
    buttons: [],
    highlight(button) {
      hover.visible = Boolean(button);
      if (!button) return;
      const { x, y, width, height } = button;
      hover.scale.set(width / canvas.width * kioskScreenWidth, height / canvas.height * kioskScreenHeight, 1);
      hover.position.set(
        ((x + width / 2) / canvas.width - 0.5) * kioskScreenWidth,
        (0.5 - (y + height / 2) / canvas.height) * kioskScreenHeight,
        screenMesh.position.z + 0.002,
      );
    },
    update(view, open, activeScenario) {
      this.buttons = drawKioskScreen(canvas.getContext("2d")!, view, open, activeScenario);
      texture.needsUpdate = true;
    },
    dispose() {
      texture.dispose();
      [frameMaterial, trimMaterial, standMaterial].forEach((material) => material.dispose());
      group.traverse((object) => {
        if ((object as THREE.Mesh).geometry) (object as THREE.Mesh).geometry.dispose();
        const material = (object as THREE.Mesh).material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material?.dispose?.();
      });
    },
  };

  tablet.update(
    {
      screen: "drinks",
      language: "en",
      drinkPage: 0,
      selected: { quantity: 1, toppings: [] },
      cart: [],
    },
    false,
    scenario,
  );

  return tablet;
}

function kioskButtonFromHit(tablet: KioskTablet, hit: THREE.Intersection): KioskButton | undefined {
  const localPoint = tablet.screenMesh.worldToLocal(hit.point.clone());
  const x = (localPoint.x / kioskScreenWidth + 0.5) * tablet.canvas.width;
  const y = (0.5 - localPoint.y / kioskScreenHeight) * tablet.canvas.height;
  return tablet.buttons.find((button) => x >= button.x && x <= button.x + button.width && y >= button.y && y <= button.y + button.height);
}

function createControllerRay() {
  const geometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -1.8),
  ]);
  const material = new THREE.LineBasicMaterial({
    color: 0xf1e7c8,
    transparent: true,
    opacity: 0.74,
    depthTest: false,
  });
  const ray = new THREE.Line(geometry, material);
  ray.renderOrder = 120;
  return ray;
}

function drawKioskScreen(ctx: CanvasRenderingContext2D, view: KioskViewModel, open: boolean, scenario: ScenarioDefinition): KioskButton[] {
  const { width, height } = ctx.canvas;
  const buttons: KioskButton[] = [];
  ctx.clearRect(0, 0, width, height);
  drawKioskBackground(ctx);

  if (!open) {
    drawClosedKiosk(ctx, view, buttons, scenario);
    return buttons;
  }

  drawKioskHeader(ctx, view, buttons, scenario);
  if (view.screen === "customize") drawCustomizeScreen(ctx, view, buttons, scenario);
  else if (view.screen === "cart") drawCartScreen(ctx, view, buttons, scenario);
  else if (view.screen === "receipt") drawReceiptScreen(ctx, view, buttons, scenario);
  else drawDrinkScreen(ctx, view, buttons, scenario);
  return buttons;
}

function drawKioskBackground(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas;
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "#fff5d8");
  bg.addColorStop(0.58, "#f1e7c8");
  bg.addColorStop(1, "#d9caa1");
  ctx.fillStyle = bg;
  roundRect(ctx, 0, 0, width, height, 18);
  ctx.fill();
  ctx.fillStyle = "rgba(48, 45, 24, 0.05)";
  for (let y = 42; y < height; y += 54) ctx.fillRect(0, y, width, 1);
}

function drawClosedKiosk(ctx: CanvasRenderingContext2D, view: KioskViewModel, buttons: KioskButton[], scenario: ScenarioDefinition) {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#302d18";
  ctx.font = "900 72px system-ui, sans-serif";
  ctx.fillText(copy(view.receipt ? "title" : "tapToOrder", view.language, scenario), 512, 300);
  ctx.fillStyle = "rgba(48, 45, 24, 0.64)";
  ctx.font = "800 34px system-ui, sans-serif";
  ctx.fillText(view.receipt ? `${copy("total", view.language, scenario)} ${view.receipt.total} ${scenario.kiosk.currency}` : copy("publicMode", view.language, scenario), 512, 368);
  addKioskButton(ctx, buttons, 342, 464, 340, 96, copy(view.receipt ? "receipt" : "start", view.language, scenario), { type: "open" }, { tone: "primary" });
}

function drawKioskHeader(ctx: CanvasRenderingContext2D, view: KioskViewModel, buttons: KioskButton[], scenario: ScenarioDefinition) {
  ctx.fillStyle = "rgba(48, 45, 24, 0.88)";
  roundRect(ctx, 22, 20, 980, 86, 18);
  ctx.fill();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff5d8";
  ctx.font = "900 32px system-ui, sans-serif";
  ctx.fillText(copy("title", view.language, scenario), 46, 64);

  const total = view.cart.reduce((sum, item) => sum + scenario.task.orderTotal(item.order), 0);
  ctx.fillStyle = "#b8c98f";
  ctx.font = "850 23px system-ui, sans-serif";
  ctx.fillText(`${copy("cart", view.language, scenario)} ${view.cart.length} / ${total} ${scenario.kiosk.currency}`, 276, 64);

  const languages: KioskLanguage[] = ["en", "zh"];
  languages.forEach((language, index) => {
    addKioskButton(ctx, buttons, 706 + index * 90, 34, 76, 46, languageLabel(language), { type: "setLanguage", language }, {
      tone: language === view.language ? "primary" : undefined,
      small: true,
    });
  });
  addKioskButton(ctx, buttons, 884, 28, 94, 58, "X", { type: "close" }, { small: true });
}

function drawDrinkScreen(ctx: CanvasRenderingContext2D, view: KioskViewModel, buttons: KioskButton[], scenario: ScenarioDefinition) {
  const { drinks } = scenario.menu;
  drawSectionTitle(ctx, copy("chooseDrink", view.language, scenario), 52, 144);
  const pageSize = scenario.kiosk.pageSize;
  const pageCount = Math.ceil(drinks.length / pageSize);
  const page = Math.min(view.drinkPage, pageCount - 1);
  drinks.slice(page * pageSize, page * pageSize + pageSize).forEach((drink, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = 52 + col * 462;
    const y = 184 + row * 86;
    addKioskButton(ctx, buttons, x, y, 420, 68, `${optionLabel(drink, view.language, scenario)}  ${drink.price ?? 0}${scenario.kiosk.currency}`, { type: "selectDrink", id: drink.id }, { align: "left" });
  });

  addKioskButton(ctx, buttons, 52, 582, 150, 64, copy("previous", view.language, scenario), { type: "previousDrinkPage" }, { disabled: page <= 0, tone: "ghost" });
  addKioskButton(ctx, buttons, 224, 582, 170, 64, `${page + 1}/${pageCount}`, { type: "previousDrinkPage" }, { disabled: true, tone: "ghost" });
  addKioskButton(ctx, buttons, 416, 582, 150, 64, copy("next", view.language, scenario), { type: "nextDrinkPage" }, { disabled: page >= pageCount - 1, tone: "ghost" });
  addKioskButton(ctx, buttons, 712, 582, 238, 64, copy("viewCart", view.language, scenario), { type: "showCart" }, { tone: view.cart.length ? "primary" : "ghost" });
}

function drawCustomizeScreen(ctx: CanvasRenderingContext2D, view: KioskViewModel, buttons: KioskButton[], scenario: ScenarioDefinition) {
  const { drinks, sizes, sweetnessLevels, iceLevels, toppings } = scenario.menu;
  const order = view.selected;
  drawSectionTitle(ctx, optionLabel(order.drink ?? drinks[0], view.language, scenario), 52, 138);
  ctx.fillStyle = "rgba(48, 45, 24, 0.68)";
  ctx.font = "800 24px system-ui, sans-serif";
  ctx.fillText(`${copy("lineTotal", view.language, scenario)} ${scenario.task.orderTotal(order)} ${scenario.kiosk.currency}`, 52, 174);

  drawOptionRow(ctx, buttons, copy("size", view.language, scenario), sizes, order.size?.id, view.language, "setSize", 52, 214, scenario);
  drawOptionRow(ctx, buttons, copy("sweetness", view.language, scenario), sweetnessLevels, order.sweetness?.id, view.language, "setSweetness", 52, 308, scenario);
  drawOptionRow(ctx, buttons, copy("ice", view.language, scenario), iceLevels, order.ice?.id, view.language, "setIce", 52, 402, scenario);

  drawSectionTitle(ctx, copy("toppings", view.language, scenario), 52, 514, 24);
  toppings.forEach((topping, index) => {
    const selected = order.toppings.some((item) => item.id === topping.id);
    const col = index % 5;
    const row = Math.floor(index / 5);
    addKioskButton(ctx, buttons, 52 + col * 182, 538 + row * 54, 160, 42, optionLabel(topping, view.language, scenario), { type: "toggleTopping", id: topping.id }, {
      tone: selected ? "primary" : "ghost",
      small: true,
    });
  });

  addKioskButton(ctx, buttons, 606, 132, 64, 52, "-", { type: "setQuantity", quantity: Math.max(1, order.quantity - 1) }, { tone: "ghost" });
  ctx.fillStyle = "#302d18";
  ctx.font = "900 30px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(String(order.quantity), 714, 158);
  addKioskButton(ctx, buttons, 758, 132, 64, 52, "+", { type: "setQuantity", quantity: Math.min(9, order.quantity + 1) }, { tone: "ghost" });
  addKioskButton(ctx, buttons, 52, 648, 170, 52, copy("back", view.language, scenario), { type: "back" }, { tone: "ghost" });
  addKioskButton(ctx, buttons, 708, 642, 242, 58, copy("add", view.language, scenario), { type: "addToCart" }, { tone: "primary" });
}

function drawOptionRow(
  ctx: CanvasRenderingContext2D,
  buttons: KioskButton[],
  title: string,
  options: MenuOption[],
  selectedId: string | undefined,
  language: KioskLanguage,
  actionType: "setSize" | "setSweetness" | "setIce",
  x: number,
  y: number,
  scenario: ScenarioDefinition,
) {
  ctx.fillStyle = "rgba(48, 45, 24, 0.72)";
  ctx.font = "900 24px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(title, x, y);
  options.forEach((option, index) => {
    const buttonWidth = actionType === "setSize" ? 150 : 158;
    addKioskButton(ctx, buttons, x + index * (buttonWidth + 12), y + 18, buttonWidth, 46, optionLabel(option, language, scenario), { type: actionType, id: option.id }, {
      tone: option.id === selectedId ? "primary" : "ghost",
      small: true,
    });
  });
}

function drawCartScreen(ctx: CanvasRenderingContext2D, view: KioskViewModel, buttons: KioskButton[], scenario: ScenarioDefinition) {
  drawSectionTitle(ctx, copy("cart", view.language, scenario), 52, 144);
  if (!view.cart.length) {
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(48, 45, 24, 0.62)";
    ctx.font = "850 34px system-ui, sans-serif";
    ctx.fillText(copy("emptyCart", view.language, scenario), 512, 330);
  }
  view.cart.slice(0, 5).forEach((item, index) => {
    const y = 190 + index * 72;
    ctx.fillStyle = index % 2 ? "rgba(255, 255, 255, 0.28)" : "rgba(159, 184, 143, 0.2)";
    roundRect(ctx, 52, y, 708, 54, 14);
    ctx.fill();
    ctx.fillStyle = "#302d18";
    ctx.font = "850 24px system-ui, sans-serif";
    ctx.textAlign = "left";
    wrapCanvasText(ctx, scenario.task.describeOrder(item.order), 560, 1).forEach((line) => ctx.fillText(line, 74, y + 34));
    ctx.textAlign = "right";
    ctx.fillText(`${scenario.task.orderTotal(item.order)} ${scenario.kiosk.currency}`, 742, y + 34);
    addKioskButton(ctx, buttons, 786, y + 6, 128, 42, copy("remove", view.language, scenario), { type: "removeItem", id: item.id }, { tone: "ghost", small: true });
  });

  if (view.cart.length > 5) {
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(48, 45, 24, 0.62)";
    ctx.font = "800 22px system-ui, sans-serif";
    ctx.fillText(`+${view.cart.length - 5}`, 74, 562);
  }

  ctx.textAlign = "right";
  ctx.fillStyle = "#302d18";
  ctx.font = "900 40px system-ui, sans-serif";
  const total = view.cart.reduce((sum, item) => sum + scenario.task.orderTotal(item.order), 0);
  ctx.fillText(`${copy("total", view.language, scenario)} ${total} ${scenario.kiosk.currency}`, 950, 582);
  addKioskButton(ctx, buttons, 52, 642, 170, 58, copy("addMore", view.language, scenario), { type: "back" }, { tone: "ghost" });
  addKioskButton(ctx, buttons, 244, 642, 170, 58, copy("clear", view.language, scenario), { type: "clearCart" }, { tone: "ghost", disabled: !view.cart.length });
  addKioskButton(ctx, buttons, 708, 642, 242, 58, copy("checkout", view.language, scenario), { type: "checkout" }, { tone: "primary", disabled: !view.cart.length });
}

function drawReceiptScreen(ctx: CanvasRenderingContext2D, view: KioskViewModel, buttons: KioskButton[], scenario: ScenarioDefinition) {
  drawSectionTitle(ctx, copy("receipt", view.language, scenario), 52, 144);
  const receipt = view.receipt;
  const lines = receipt?.lines ?? [];
  lines.slice(0, 6).forEach((line, index) => {
    ctx.fillStyle = index % 2 ? "rgba(255, 255, 255, 0.22)" : "rgba(159, 184, 143, 0.16)";
    roundRect(ctx, 70, 190 + index * 58, 884, 44, 12);
    ctx.fill();
    ctx.fillStyle = "#302d18";
    ctx.font = "820 22px system-ui, sans-serif";
    ctx.textAlign = "left";
    wrapCanvasText(ctx, line, 810, 1).forEach((text) => ctx.fillText(text, 94, 218 + index * 58));
  });
  ctx.textAlign = "right";
  ctx.fillStyle = "#302d18";
  ctx.font = "900 48px system-ui, sans-serif";
  ctx.fillText(`${copy("total", view.language, scenario)} ${receipt?.total ?? 0} ${scenario.kiosk.currency}`, 950, 582);
  addKioskButton(ctx, buttons, 52, 642, 170, 58, copy("newOrder", view.language, scenario), { type: "newOrder" }, { tone: "ghost" });
  addKioskButton(ctx, buttons, 708, 642, 242, 58, copy("done", view.language, scenario), { type: "close" }, { tone: "primary" });
}

function addKioskButton(
  ctx: CanvasRenderingContext2D,
  buttons: KioskButton[],
  x: number,
  y: number,
  width: number,
  height: number,
  label: string,
  action: KioskAction,
  options: { tone?: "primary" | "ghost"; disabled?: boolean; small?: boolean; align?: "left" | "center" } = {},
) {
  const disabled = Boolean(options.disabled);
  const tone = options.tone ?? "default";
  const fill = disabled
    ? "rgba(48, 45, 24, 0.14)"
    : tone === "primary"
      ? "#9fb88f"
      : tone === "ghost"
        ? "rgba(48, 45, 24, 0.08)"
        : "#fffaf0";
  ctx.fillStyle = fill;
  roundRect(ctx, x, y, width, height, 12);
  ctx.fill();
  ctx.strokeStyle = tone === "primary" ? "rgba(48, 45, 24, 0.22)" : "rgba(48, 45, 24, 0.16)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = disabled ? "rgba(48, 45, 24, 0.36)" : "#302d18";
  ctx.font = `${options.small ? 760 : 850} ${options.small ? 21 : 25}px system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = options.align === "left" ? "left" : "center";
  const lines = wrapCanvasText(ctx, label, width - 28, options.small ? 1 : 2);
  lines.forEach((line, index) => {
    const textY = y + height / 2 + (index - (lines.length - 1) / 2) * (options.small ? 22 : 26);
    ctx.fillText(line, options.align === "left" ? x + 20 : x + width / 2, textY);
  });
  if (!disabled) buttons.push({ x, y, width, height, action });
}

function drawSectionTitle(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size = 34) {
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#302d18";
  ctx.font = `900 ${size}px system-ui, sans-serif`;
  ctx.fillText(text, x, y);
}

function copy(key: keyof ScenarioDefinition["kiosk"]["copy"], language: KioskLanguage, scenario: ScenarioDefinition) {
  return scenario.kiosk.copy[key]?.[language] ?? key;
}

function optionLabel(option: MenuOption, language: KioskLanguage, scenario: ScenarioDefinition) {
  const english = scenario.kiosk.englishOptionLabels[option.id] ?? option.label;
  if (language === "en") return english;
  return option.label;
}

function languageLabel(language: KioskLanguage) {
  if (language === "en") return "EN";
  return "中文";
}

function getDebugParams() {
  const params = new URLSearchParams(window.location.search);
  const questLike = isQuestLikeDevice();
  const tuple = (name: string, fallback: [number, number, number]) => {
    const raw = params.get(name);
    if (!raw) return fallback;
    const values = raw.split(",").map(Number);
    return values.length === 3 && values.every(Number.isFinite) ? (values as [number, number, number]) : fallback;
  };
  const numberParam = (name: string, fallback: number) => {
    const raw = params.get(name);
    if (raw === null) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  };
  const optionalNumberParam = (name: string, fallback?: number) => {
    const raw = params.get(name);
    if (raw === null) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
  };
  const boundedNumberParam = (name: string, fallback: number, min: number, max: number) => {
    return THREE.MathUtils.clamp(numberParam(name, fallback), min, max);
  };
  const defaultPixelRatio = questLike ? 1 : Math.min(window.devicePixelRatio, 2);

  return {
    bare: params.get("bare") === "1",
    noXr: params.get("noXr") === "1",
    simpleSplat: params.get("simpleSplat") === "1",
    gltfCharacters: params.get("avatar") === "glb",
    flipSplat: params.get("flip") === "1",
    camera: tuple("cam", [0, 1.45, 0.15]),
    target: tuple("target", [0, 1.45, -1.6]),
    splat: tuple("splat", [0, 0, 0]),
    splatScale: numberParam("splatScale", 1),
    fov: numberParam("fov", 62),
    pixelRatio: boundedNumberParam("pixelRatio", defaultPixelRatio, 0.5, 2),
    xrFramebufferScale: boundedNumberParam("xrScale", questLike ? 0.72 : 1, 0.5, 1.25),
    lodEnabled: params.get("lod") !== "0",
    lodSplatCount: optionalNumberParam("lodSplatCount", questLike ? 450_000 : undefined),
    lodRenderScale: boundedNumberParam("lodRenderScale", questLike ? 1.75 : 1.25, 1, 5),
    sparkMaxStdDev: boundedNumberParam("maxStdDev", Math.sqrt(5), Math.sqrt(4), Math.sqrt(9)),
    splatLodScale: boundedNumberParam("splatLodScale", questLike ? 0.85 : 1, 0.25, 2),
  };
}

function isQuestLikeDevice() {
  return /Quest|OculusBrowser|Meta Quest/i.test(navigator.userAgent);
}

function createFirstPersonLookControls(camera: THREE.PerspectiveCamera, element: HTMLElement, initialTarget: THREE.Vector3) {
  const sensitivity = 0.0028;
  const minPitch = -0.68;
  const maxPitch = 0.62;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let yaw = 0;
  let pitch = 0;
  let smoothYaw = 0;
  let smoothPitch = 0;
  let enabled = true;

  const setFromTarget = (target: THREE.Vector3) => {
    const direction = target.clone().sub(camera.position).normalize();
    yaw = Math.atan2(-direction.x, -direction.z);
    pitch = THREE.MathUtils.clamp(Math.asin(direction.y), minPitch, maxPitch);
    smoothYaw = yaw;
    smoothPitch = pitch;
    applyRotation();
  };

  const applyRotation = () => {
    camera.rotation.order = "YXZ";
    camera.rotation.set(smoothPitch, smoothYaw, 0);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!enabled) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    dragging = true;
    lastX = event.clientX;
    lastY = event.clientY;
    element.setPointerCapture(event.pointerId);
    element.classList.add("is-looking");
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!enabled || !dragging) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    yaw -= dx * sensitivity;
    pitch = THREE.MathUtils.clamp(pitch - dy * sensitivity, minPitch, maxPitch);
  };

  const onPointerUp = (event: PointerEvent) => {
    dragging = false;
    if (element.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId);
    }
    element.classList.remove("is-looking");
  };

  const onContextMenu = (event: MouseEvent) => event.preventDefault();

  element.addEventListener("pointerdown", onPointerDown);
  element.addEventListener("pointermove", onPointerMove);
  element.addEventListener("pointerup", onPointerUp);
  element.addEventListener("pointercancel", onPointerUp);
  element.addEventListener("contextmenu", onContextMenu);
  setFromTarget(initialTarget);

  return {
    update(delta: number) {
      if (!enabled) return;
      smoothYaw = THREE.MathUtils.damp(smoothYaw, yaw, 20, delta);
      smoothPitch = THREE.MathUtils.damp(smoothPitch, pitch, 20, delta);
      applyRotation();
    },
    setEnabled(next: boolean) {
      enabled = next;
      if (!enabled) {
        dragging = false;
        element.classList.remove("is-looking");
      }
    },
    reset(target: THREE.Vector3) {
      setFromTarget(target);
    },
    dispose() {
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("pointermove", onPointerMove);
      element.removeEventListener("pointerup", onPointerUp);
      element.removeEventListener("pointercancel", onPointerUp);
      element.removeEventListener("contextmenu", onContextMenu);
    },
  };
}

interface MenuBoardRow {
  label: string;
  price?: string;
  detail?: string;
}

interface MenuBoardPalette {
  faceTop: string;
  face: string;
  faceBottom: string;
  frame: string;
  frameDark: string;
  trim: string;
  ink: string;
  muted: string;
  row: string;
  rowAlt: string;
}

interface MenuBoardSpec {
  x: number;
  title: string;
  subtitle: string;
  footer: string;
  rotationY: number;
  palette: MenuBoardPalette;
  rows: MenuBoardRow[];
}

function createMenuBoards(scenario: ScenarioDefinition): THREE.Group {
  const group = new THREE.Group();
  const boardWidth = 0.435;
  const boardHeight = 0.595;
  const boardGeometry = new THREE.PlaneGeometry(boardWidth, boardHeight);
  const shadowGeometry = new THREE.PlaneGeometry(boardWidth + 0.045, boardHeight + 0.055);
  const backingGeometry = new THREE.PlaneGeometry(1.42, 0.66);
  const fasciaGeometry = new THREE.PlaneGeometry(1.4, 0.16);
  const pinGeometry = new THREE.CircleGeometry(0.011, 20);
  const pinMaterial = new THREE.MeshStandardMaterial({ color: 0xb99754, roughness: 0.54, metalness: 0.1 });
  const backingTexture = makeMenuBackingTexture();
  const fasciaTexture = makeMenuFasciaTexture();
  const backingMaterial = new THREE.MeshStandardMaterial({
    map: backingTexture,
    emissiveMap: backingTexture,
    transparent: true,
    opacity: 1,
    alphaTest: 0.02,
    roughness: 0.94,
    metalness: 0.01,
    emissive: 0xffffff,
    emissiveIntensity: 0.018,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const fasciaMaterial = new THREE.MeshStandardMaterial({
    map: fasciaTexture,
    emissiveMap: fasciaTexture,
    transparent: true,
    opacity: 0.98,
    alphaTest: 0.03,
    roughness: 0.88,
    metalness: 0.01,
    emissive: 0xffffff,
    emissiveIntensity: 0.02,
    side: THREE.DoubleSide,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const backing = new THREE.Mesh(backingGeometry, backingMaterial);
  backing.position.set(-0.075, -0.015, -0.026);
  backing.renderOrder = 16;
  group.add(backing);

  const fascia = new THREE.Mesh(fasciaGeometry, fasciaMaterial);
  fascia.position.set(0, -boardHeight * 0.5 - 0.045, -0.004);
  fascia.renderOrder = 19;
  group.add(fascia);

  const boards: MenuBoardSpec[] = scenario.scene.menuBoards;

  boards.forEach((board) => {
    const shadow = new THREE.Mesh(
      shadowGeometry,
      new THREE.MeshBasicMaterial({
        color: 0x120c08,
        transparent: true,
        opacity: 0.055,
        side: THREE.DoubleSide,
        depthWrite: false,
        depthTest: true,
      }),
    );
    shadow.position.set(board.x + 0.012, -0.016, -0.014);
    shadow.rotation.y = board.rotationY;
    shadow.renderOrder = 17;
    group.add(shadow);

    const texture = makeBoardTexture(board);
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      emissiveMap: texture,
      transparent: true,
      opacity: 0.965,
      roughness: 0.88,
      metalness: 0.01,
      emissive: 0xffffff,
      emissiveIntensity: 0.062,
      side: THREE.DoubleSide,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const mesh = new THREE.Mesh(boardGeometry, material);
    mesh.position.set(board.x, 0, 0);
    mesh.rotation.y = board.rotationY;
    mesh.renderOrder = 22;
    group.add(mesh);

    [
      [-boardWidth * 0.38, boardHeight * 0.43],
      [boardWidth * 0.38, boardHeight * 0.43],
      [-boardWidth * 0.38, -boardHeight * 0.43],
      [boardWidth * 0.38, -boardHeight * 0.43],
    ].forEach(([pinX, pinY]) => {
      const pin = new THREE.Mesh(pinGeometry, pinMaterial);
      pin.position.set(board.x + pinX, pinY, 0.006);
      pin.rotation.y = board.rotationY;
      pin.renderOrder = 24;
      group.add(pin);
    });
  });

  return group;
}

function makeMenuBackingTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 496;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const base = ctx.createLinearGradient(0, 0, 0, canvas.height);
  base.addColorStop(0, "rgba(181, 123, 78, 0.96)");
  base.addColorStop(0.38, "rgba(142, 94, 58, 0.98)");
  base.addColorStop(1, "rgba(103, 67, 42, 0.94)");
  ctx.fillStyle = base;
  roundRect(ctx, 8, 8, canvas.width - 16, canvas.height - 16, 34);
  ctx.fill();

  ctx.save();
  roundRect(ctx, 8, 8, canvas.width - 16, canvas.height - 16, 34);
  ctx.clip();
  for (let stripe = 0; stripe < 11; stripe += 1) {
    const y = 18 + stripe * 44;
    const tone = stripe % 2 === 0 ? "rgba(255, 245, 216, 0.04)" : "rgba(48, 45, 24, 0.06)";
    ctx.fillStyle = tone;
    ctx.fillRect(8, y, canvas.width - 16, 2);
  }

  for (let line = 0; line < 20; line += 1) {
    const y = seededNoise(line, 11.2) * canvas.height;
    const alpha = 0.028 + seededNoise(line, 14.8) * 0.052;
    ctx.strokeStyle = `rgba(255, 245, 216, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 1 + seededNoise(line, 21.1) * 2;
    ctx.beginPath();
    ctx.moveTo(26, y);
    for (let x = 88; x < canvas.width - 26; x += 80) {
      ctx.lineTo(x, y + (seededNoise(line + x, 5.7) - 0.5) * 18);
    }
    ctx.stroke();
  }

  const vignette = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, 130, canvas.width / 2, canvas.height / 2, 610);
  vignette.addColorStop(0, "rgba(255, 245, 216, 0.045)");
  vignette.addColorStop(0.62, "rgba(48, 45, 24, 0.015)");
  vignette.addColorStop(1, "rgba(16, 10, 6, 0.16)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();

  ctx.globalCompositeOperation = "destination-in";
  const horizontalMask = ctx.createLinearGradient(0, 0, canvas.width, 0);
  horizontalMask.addColorStop(0, "rgba(0, 0, 0, 0)");
  horizontalMask.addColorStop(0.075, "rgba(0, 0, 0, 0.72)");
  horizontalMask.addColorStop(0.15, "rgba(0, 0, 0, 1)");
  horizontalMask.addColorStop(0.85, "rgba(0, 0, 0, 1)");
  horizontalMask.addColorStop(0.925, "rgba(0, 0, 0, 0.72)");
  horizontalMask.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = horizontalMask;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const verticalMask = ctx.createLinearGradient(0, 0, 0, canvas.height);
  verticalMask.addColorStop(0, "rgba(0, 0, 0, 0)");
  verticalMask.addColorStop(0.14, "rgba(0, 0, 0, 0.58)");
  verticalMask.addColorStop(0.28, "rgba(0, 0, 0, 1)");
  verticalMask.addColorStop(0.88, "rgba(0, 0, 0, 1)");
  verticalMask.addColorStop(0.95, "rgba(0, 0, 0, 0.76)");
  verticalMask.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = verticalMask;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over";

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function makeMenuFasciaTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const body = ctx.createLinearGradient(0, 0, 0, canvas.height);
  body.addColorStop(0, "rgba(102, 67, 41, 0.98)");
  body.addColorStop(0.5, "rgba(129, 83, 48, 0.98)");
  body.addColorStop(1, "rgba(69, 43, 27, 0.96)");
  ctx.fillStyle = body;
  roundRect(ctx, 8, 4, canvas.width - 16, canvas.height - 10, 10);
  ctx.fill();

  ctx.save();
  roundRect(ctx, 8, 4, canvas.width - 16, canvas.height - 10, 10);
  ctx.clip();
  for (let line = 0; line < 16; line += 1) {
    const y = 16 + seededNoise(line, 42.2) * (canvas.height - 32);
    ctx.strokeStyle = line % 2 === 0 ? "rgba(255, 245, 216, 0.08)" : "rgba(48, 30, 18, 0.14)";
    ctx.lineWidth = 1 + seededNoise(line, 8.7) * 2;
    ctx.beginPath();
    ctx.moveTo(16, y);
    for (let x = 80; x < canvas.width - 12; x += 80) {
      ctx.lineTo(x, y + (seededNoise(line + x, 2.9) - 0.5) * 9);
    }
    ctx.stroke();
  }
  const bottomShade = ctx.createLinearGradient(0, 0, 0, canvas.height);
  bottomShade.addColorStop(0, "rgba(255, 245, 216, 0.08)");
  bottomShade.addColorStop(0.46, "rgba(255, 245, 216, 0)");
  bottomShade.addColorStop(1, "rgba(24, 15, 9, 0.28)");
  ctx.fillStyle = bottomShade;
  ctx.fillRect(8, 4, canvas.width - 16, canvas.height - 10);
  ctx.restore();

  const sideMask = ctx.createLinearGradient(0, 0, canvas.width, 0);
  sideMask.addColorStop(0, "rgba(0, 0, 0, 0)");
  sideMask.addColorStop(0.04, "rgba(0, 0, 0, 0.72)");
  sideMask.addColorStop(0.09, "rgba(0, 0, 0, 1)");
  sideMask.addColorStop(0.5, "rgba(0, 0, 0, 1)");
  sideMask.addColorStop(0.91, "rgba(0, 0, 0, 1)");
  sideMask.addColorStop(0.96, "rgba(0, 0, 0, 0.72)");
  sideMask.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = sideMask;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over";

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function makeBoardTexture(board: MenuBoardSpec): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 576;
  canvas.height = 800;
  const ctx = canvas.getContext("2d")!;

  drawBoardBase(ctx, board.palette);
  drawBoardHeader(ctx, board);
  drawBoardRows(ctx, board.rows, board.palette);
  drawBoardFooter(ctx, board.footer, board.palette);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function drawBoardBase(ctx: CanvasRenderingContext2D, palette: MenuBoardPalette) {
  const { width, height } = ctx.canvas;

  ctx.fillStyle = palette.frameDark;
  roundRect(ctx, 0, 0, width, height, 22);
  ctx.fill();

  const frame = ctx.createLinearGradient(0, 0, width, height);
  frame.addColorStop(0, palette.frame);
  frame.addColorStop(0.48, "#6f4e2b");
  frame.addColorStop(1, palette.frameDark);
  ctx.fillStyle = frame;
  roundRect(ctx, 18, 18, width - 36, height - 36, 18);
  ctx.fill();

  ctx.strokeStyle = "rgba(255, 245, 216, 0.22)";
  ctx.lineWidth = 5;
  ctx.stroke();

  const face = ctx.createLinearGradient(42, 54, 42, height - 54);
  face.addColorStop(0, palette.faceTop);
  face.addColorStop(0.45, palette.face);
  face.addColorStop(1, palette.faceBottom);
  ctx.fillStyle = face;
  roundRect(ctx, 42, 52, width - 84, height - 104, 12);
  ctx.fill();

  ctx.save();
  roundRect(ctx, 42, 52, width - 84, height - 104, 12);
  ctx.clip();

  const wash = ctx.createRadialGradient(width * 0.24, 145, 40, width * 0.24, 145, 420);
  wash.addColorStop(0, "rgba(255, 245, 216, 0.22)");
  wash.addColorStop(0.62, "rgba(255, 245, 216, 0.04)");
  wash.addColorStop(1, "rgba(48, 45, 24, 0.18)");
  ctx.fillStyle = wash;
  ctx.fillRect(42, 52, width - 84, height - 104);

  const sideShade = ctx.createLinearGradient(42, 0, width - 42, 0);
  sideShade.addColorStop(0, "rgba(48, 45, 24, 0.24)");
  sideShade.addColorStop(0.12, "rgba(48, 45, 24, 0)");
  sideShade.addColorStop(0.88, "rgba(48, 45, 24, 0)");
  sideShade.addColorStop(1, "rgba(48, 45, 24, 0.26)");
  ctx.fillStyle = sideShade;
  ctx.fillRect(42, 52, width - 84, height - 104);

  drawFineGrain(ctx, 42, 52, width - 84, height - 104);
  ctx.restore();
}

function drawBoardHeader(ctx: CanvasRenderingContext2D, board: MenuBoardSpec) {
  const { width } = ctx.canvas;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = board.palette.muted;
  ctx.font = "800 20px system-ui, sans-serif";
  ctx.fillText(board.subtitle, width / 2, 86);

  ctx.save();
  ctx.shadowColor = "rgba(48, 45, 24, 0.28)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = board.palette.ink;
  ctx.font = "850 55px system-ui, sans-serif";
  ctx.fillText(board.title, width / 2, 132);
  ctx.restore();

  const divider = ctx.createLinearGradient(92, 0, width - 92, 0);
  divider.addColorStop(0, "rgba(241, 231, 200, 0)");
  divider.addColorStop(0.5, board.palette.trim);
  divider.addColorStop(1, "rgba(241, 231, 200, 0)");
  ctx.strokeStyle = divider;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(92, 184);
  ctx.lineTo(width - 92, 184);
  ctx.stroke();
}

function drawBoardRows(ctx: CanvasRenderingContext2D, rows: MenuBoardRow[], palette: MenuBoardPalette) {
  const detailed = rows.some((row) => row.detail);
  const rowHeight = detailed ? 72 : 54;
  const rowStep = detailed ? 89 : 66;
  const startY = detailed ? 284 : 278;

  rows.forEach((row, index) => {
    const y = startY + index * rowStep;
    ctx.fillStyle = index % 2 === 0 ? palette.row : palette.rowAlt;
    roundRect(ctx, 72, y - rowHeight / 2, 432, rowHeight, 12);
    ctx.fill();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = palette.ink;
    ctx.font = detailed ? "820 33px system-ui, sans-serif" : "760 37px system-ui, sans-serif";
    ctx.fillText(row.label, 94, detailed ? y - 13 : y + 1);

    if (row.detail) {
      ctx.fillStyle = palette.muted;
      ctx.font = "650 25px system-ui, sans-serif";
      ctx.fillText(row.detail, 94, y + 20);
    }

    if (row.price) {
      ctx.textAlign = "right";
      ctx.fillStyle = palette.ink;
      ctx.font = "800 35px system-ui, sans-serif";
      ctx.fillText(row.price, 478, y + 1);
    }
  });
}

function drawBoardFooter(ctx: CanvasRenderingContext2D, text: string, palette: MenuBoardPalette) {
  const { width } = ctx.canvas;
  ctx.fillStyle = "rgba(48, 45, 24, 0.26)";
  roundRect(ctx, 112, 694, width - 224, 52, 26);
  ctx.fill();
  ctx.strokeStyle = "rgba(241, 231, 200, 0.22)";
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = palette.trim;
  ctx.font = "760 24px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, width / 2, 721);
}

function drawFineGrain(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number) {
  ctx.save();
  for (let index = 0; index < 260; index += 1) {
    const px = x + seededNoise(index, 0.17) * width;
    const py = y + seededNoise(index, 4.71) * height;
    const size = 0.8 + seededNoise(index, 9.32) * 1.7;
    ctx.fillStyle = seededNoise(index, 2.01) > 0.55 ? "rgba(255, 245, 216, 0.09)" : "rgba(48, 45, 24, 0.08)";
    ctx.fillRect(px, py, size, size);
  }
  ctx.restore();
}

function seededNoise(index: number, salt: number): number {
  const raw = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return raw - Math.floor(raw);
}

function createConfettiBurst() {
  const geometry = new THREE.PlaneGeometry(0.018, 0.038);
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false });
  material.forceSinglePass = true;
  const burst = new THREE.InstancedMesh(geometry, material, 72);
  burst.name = "Confetti";
  burst.visible = false;
  burst.frustumCulled = false;
  burst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  burst.position.set(0, 1.24, -1.05);
  burst.renderOrder = 68;
  const palette = [0xffebb6, 0xafd27c, 0x7ac4ac, 0xdba549, 0xf38765, 0xffd88a];
  const transform = new THREE.Object3D();
  const pieces = Array.from({ length: burst.count }, (_, index) => {
    burst.setColorAt(index, new THREE.Color(palette[index % palette.length]));
    return {
      side: index % 2 ? 1 : -1,
      speed: 0.18 + seededNoise(index, 5.2) * 0.54,
      lift: 0.78 + seededNoise(index, 2.6) * 0.65,
      spin: 4 + seededNoise(index, 7.8) * 9,
      delay: seededNoise(index, 4.3) * 0.23,
    };
  });
  let startedAt = 0;
  return {
    group: burst,
    start(now: number) {
      startedAt = now + 0.42;
      burst.visible = true;
    },
    update(now: number, stop: boolean) {
      if (!burst.visible) return;
      const age = now - startedAt;
      if (stop || age >= 1.75) {
        burst.visible = false;
        return;
      }
      pieces.forEach(({ delay, side, lift, speed, spin }, index) => {
        const t = age - delay;
        transform.position.set(side * (0.08 + speed * t), lift * t - 1.03 * t * t, 0.09 * Math.sin(index + t));
        transform.rotation.set(spin * t, index + 4 * t, side * spin * t);
        transform.scale.setScalar(t < 0 ? 0 : 1 - THREE.MathUtils.smoothstep(t, 0.78, 1.5));
        transform.updateMatrix();
        burst.setMatrixAt(index, transform.matrix);
      });
      burst.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      burst.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

function createTextSprite(text: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "rgba(241, 231, 200, 0.94)";
  roundRect(ctx, 24, 34, 464, 158, 28);
  ctx.fill();
  ctx.strokeStyle = "rgba(132, 111, 24, 0.9)";
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.fillStyle = "#302d18";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = text.length > 3 ? "700 54px system-ui, sans-serif" : "800 128px system-ui, sans-serif";
  ctx.fillText(text, 256, 113);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.renderOrder = 90;
  sprite.scale.set(0.62, 0.31, 1);
  return sprite;
}

function createReceiptDisplay(scenario: ScenarioDefinition) {
  const group = new THREE.Group();
  group.visible = false;

  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 1040;
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  const receiptGeometry = new THREE.PlaneGeometry(0.48, 0.65);
  const shadowGeometry = new THREE.PlaneGeometry(0.48, 0.65);
  const hitGeometry = new THREE.PlaneGeometry(0.46, 0.64);

  const shadowMaterial = new THREE.MeshBasicMaterial({
    color: 0x120c08,
    map: texture,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
  });
  const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
  shadow.position.set(0.018, -0.018, -0.012);
  shadow.renderOrder = 70;

  const receiptMaterial = new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const receiptMesh = new THREE.Mesh(receiptGeometry, receiptMaterial);
  receiptMesh.renderOrder = 80;

  const hitArea = new THREE.Mesh(
    hitGeometry,
    new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    }),
  );
  hitArea.position.z = 0.018;
  hitArea.userData.focusTarget = "receipt";
  hitArea.renderOrder = 82;

  // Only upload the small changing part of the receipt during the tally.
  const scoreCanvas = document.createElement("canvas");
  scoreCanvas.width = 640;
  scoreCanvas.height = 240;
  const scoreCtx = scoreCanvas.getContext("2d")!;
  const scoreTexture = new THREE.CanvasTexture(scoreCanvas);
  scoreTexture.colorSpace = THREE.SRGBColorSpace;
  scoreTexture.generateMipmaps = false;
  scoreTexture.minFilter = THREE.LinearFilter;
  const scorePanel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.4, 0.15),
    new THREE.MeshBasicMaterial({ map: scoreTexture, transparent: true, depthWrite: false }),
  );
  scorePanel.position.set(0, 0.122, 0.001);
  scorePanel.renderOrder = 81;
  group.add(shadow, receiptMesh, scorePanel, hitArea);

  let lastFrame = -1;
  let current: Receipt;
  let labels = scenario.scene.receipt;
  const update = (receipt: Receipt, activeScenario = scenario) => {
    current = receipt;
    labels = activeScenario.scene.receipt;
    lastFrame = -1;
    drawReceiptTexture(ctx, receipt, activeScenario);
    texture.needsUpdate = true;
  };

  return {
    group,
    hitArea,
    update,
    animateScore(progress: number) {
      const frame = Math.floor(progress * 30);
      if (frame === lastFrame) return;
      lastFrame = frame;
      drawScore(scoreCtx, current, labels, progress);
      scoreTexture.needsUpdate = true;
    },
    setOpacity(opacity: number) {
      scorePanel.material.opacity = opacity;
      receiptMaterial.opacity = opacity;
      shadowMaterial.opacity = 0.24 * opacity;
    },
    dispose() {
      texture.dispose();
      scoreTexture.dispose();
      scorePanel.geometry.dispose();
      scorePanel.material.dispose();
      receiptGeometry.dispose();
      shadowGeometry.dispose();
      hitGeometry.dispose();
      receiptMaterial.dispose();
      shadowMaterial.dispose();
      hitArea.material.dispose();
    },
  };
}

function drawReceiptTexture(ctx: CanvasRenderingContext2D, receipt: Receipt, scenario: ScenarioDefinition) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);

  ctx.fillStyle = "#f1e7c8";
  roundRect(ctx, 28, 20, width - 56, height - 40, 18);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 245, 216, 0.58)";
  roundRect(ctx, 52, 48, width - 104, height - 96, 12);
  ctx.fill();

  ctx.strokeStyle = "rgba(132, 111, 24, 0.28)";
  ctx.lineWidth = 3;
  ctx.setLineDash([16, 14]);
  ctx.beginPath();
  ctx.moveTo(62, 188);
  ctx.lineTo(width - 62, 188);
  ctx.moveTo(62, 462);
  ctx.lineTo(width - 62, 462);
  ctx.stroke();
  ctx.setLineDash([]);

  drawReceiptPerforation(ctx, 36);
  drawReceiptPerforation(ctx, height - 36);

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#302d18";
  ctx.font = "900 54px system-ui, sans-serif";
  ctx.fillText(scenario.scene.receipt.title, width / 2, 72);
  ctx.fillStyle = "#846f18";
  ctx.font = "800 26px system-ui, sans-serif";
  ctx.fillText(receipt.mode === "arcade" ? scenario.scene.receipt.arcadeSubtitle : scenario.scene.receipt.openSubtitle, width / 2, 134);

  ctx.fillStyle = "#302d18";
  ctx.textAlign = "left";
  ctx.font = "800 32px system-ui, sans-serif";
  const lines = receipt.lines.flatMap((line) => {
    if (ctx.measureText(line).width <= width - 148) return [line];
    // Keep short order options together when the last word would straddle a line.
    let split = line.lastIndexOf("，");
    while (split > 0 && ctx.measureText(line.slice(0, split + 1)).width > width - 148) {
      split = line.lastIndexOf("，", split - 1);
    }
    if (split > 0 && ctx.measureText(line.slice(split + 1)).width <= width - 148) {
      return [line.slice(0, split + 1), line.slice(split + 1)];
    }
    return wrapCanvasText(ctx, line, width - 148, 2);
  });
  const lineHeight = Math.min(58, 450 / Math.max(1, lines.length));
  lines.forEach((line, index) => {
    ctx.fillText(line, 74, 496 + index * lineHeight);
  });
  ctx.textAlign = "right";
  ctx.fillStyle = "#846f18";
  ctx.font = "750 24px system-ui, sans-serif";
  ctx.fillText(new Date(receipt.createdAt).toLocaleTimeString(scenario.locale, { hour: "2-digit", minute: "2-digit" }), width - 74, 954);
}

function drawScore(ctx: CanvasRenderingContext2D, receipt: Receipt, labels: ScenarioDefinition["scene"]["receipt"], progress: number) {
  ctx.clearRect(0, 0, 640, 240);
  ctx.textBaseline = "middle";
  let total = 0;
  labels.scoreParts.forEach((part, index) => {
    const y = 36 + index * 56;
    const delay = index * 0.11;
    const fill = THREE.MathUtils.smoothstep(progress, delay, 0.67 + delay);
    const points = Math.round(receipt.scoreParts[part.key] * fill);
    total += points;
    ctx.textAlign = "left";
    ctx.fillStyle = "#453721";
    ctx.font = "800 28px system-ui, sans-serif";
    ctx.fillText(part.label, 262, y);
    ctx.textAlign = "right";
    ctx.fillText(String(points), 624, y);
    ctx.fillStyle = "#e4d9b8";
    roundRect(ctx, 340, y - 9, 220, 18, 9);
    ctx.fill();
    if (points > 0) {
      const width = 220 * points / part.max;
      ctx.fillStyle = "#547755";
      roundRect(ctx, 340, y - 9, width, 18, Math.min(9, width / 2));
      ctx.fill();
    }
  });
  ctx.textAlign = "center";
  ctx.fillStyle = "#345438";
  ctx.font = "900 128px system-ui, sans-serif";
  ctx.fillText(String(progress === 1 ? receipt.score : total), 119, 100, 220);
  ctx.fillStyle = "#846f18";
  ctx.font = "900 34px system-ui, sans-serif";
  ctx.fillText(labels.scoreUnit, 119, 190);
}

function drawReceiptPerforation(ctx: CanvasRenderingContext2D, y: number) {
  ctx.save();
  ctx.fillStyle = "#302d18";
  ctx.globalAlpha = 0.14;
  for (let x = 58; x < ctx.canvas.width - 54; x += 26) {
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function createDynamicPanelSprite(options: {
  width: number;
  height: number;
  title: string;
  accent: string;
  background: string;
  textColor: string;
  titleFont?: string;
  bodyFont?: string;
  bodyTop?: number;
  lineHeight?: number;
  maxLines?: number;
}) {
  const canvas = document.createElement("canvas");
  canvas.width = options.width;
  canvas.height = options.height;
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    }),
  );
  sprite.renderOrder = 100;

  const update = (text: string, title = options.title) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = options.background;
    roundRect(ctx, 18, 18, canvas.width - 36, canvas.height - 36, 34);
    ctx.fill();
    ctx.strokeStyle = "rgba(241, 231, 200, 0.2)";
    ctx.lineWidth = 8;
    ctx.stroke();

    ctx.fillStyle = options.accent;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = options.titleFont ?? "800 44px system-ui, sans-serif";
    ctx.fillText(title, 64, 52);

    ctx.fillStyle = options.textColor;
    ctx.font = options.bodyFont ?? "800 66px system-ui, sans-serif";
    const lines = wrapCanvasText(ctx, text, canvas.width - 128, options.maxLines ?? 2);
    lines.forEach((line, index) => {
      ctx.fillText(line, 64, (options.bodyTop ?? 118) + index * (options.lineHeight ?? 76));
    });

    texture.needsUpdate = true;
  };

  update("");
  return { sprite, update };
}

function createLoadingPanelSprite(scenario: ScenarioDefinition) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 520;
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.name = "loading-panel";
  sprite.renderOrder = 180;

  const update = (title: string, status: string, progress: number, ready = false) => {
    const clampedProgress = THREE.MathUtils.clamp(progress, 0, 100);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const bg = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    bg.addColorStop(0, "rgba(35, 31, 20, 0.94)");
    bg.addColorStop(1, "rgba(62, 54, 31, 0.92)");
    ctx.fillStyle = bg;
    roundRect(ctx, 34, 34, canvas.width - 68, canvas.height - 68, 38);
    ctx.fill();
    ctx.strokeStyle = "rgba(241, 231, 200, 0.28)";
    ctx.lineWidth = 8;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "#b8c98f";
    ctx.font = "900 42px system-ui, sans-serif";
    ctx.fillText(title, 90, 104);

    ctx.fillStyle = "rgba(255, 245, 216, 0.82)";
    ctx.font = "780 34px system-ui, sans-serif";
    wrapCanvasText(ctx, status, 820, 2).forEach((line, index) => {
      ctx.fillText(line, 90, 184 + index * 42);
    });

    ctx.fillStyle = "rgba(255, 245, 216, 0.18)";
    roundRect(ctx, 90, 316, 780, 34, 17);
    ctx.fill();
    ctx.fillStyle = "#b8c98f";
    roundRect(ctx, 90, 316, 780 * (clampedProgress / 100), 34, 17);
    ctx.fill();

    ctx.textAlign = "right";
    ctx.fillStyle = "#fff5d8";
    ctx.font = "900 40px system-ui, sans-serif";
    ctx.fillText(`${Math.round(clampedProgress)}%`, 920, 308);

    if (ready) {
      ctx.textAlign = "center";
      ctx.fillStyle = "#b8c98f";
      roundRect(ctx, 668, 420, 220, 58, 18);
      ctx.fill();
      ctx.fillStyle = "#302d18";
      ctx.font = "900 30px system-ui, sans-serif";
      ctx.fillText("Enter", 778, 434);
      ctx.fillStyle = "rgba(255, 245, 216, 0.76)";
      ctx.font = "760 24px system-ui, sans-serif";
      ctx.fillText("Select to begin", 778, 478);
    }

    texture.needsUpdate = true;
  };

  update(scenario.card.title, scenario.scene.loading.world, 0);
  return {
    sprite,
    update,
    dispose() {
      texture.dispose();
      material.dispose();
    },
  };
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const chunks = text.includes(" ") ? text.split(/\s+/g) : Array.from(text);
  const lines: string[] = [];
  let line = "";

  chunks.forEach((chunk) => {
    const candidate = text.includes(" ") ? `${line}${line ? " " : ""}${chunk}` : `${line}${chunk}`;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = chunk;
    } else {
      line = candidate;
    }
  });

  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const clipped = lines.slice(0, maxLines);
    clipped[maxLines - 1] = `${clipped[maxLines - 1].slice(0, Math.max(1, clipped[maxLines - 1].length - 1))}…`;
    return clipped;
  }
  return lines;
}

function applyCashierRootPose(root: THREE.Object3D, tuning: CashierPoseTuning, bob = 0) {
  root.position.set(CASHIER_POS[0], CASHIER_POS[1] + tuning.rootY + bob, CASHIER_POS[2] + tuning.rootZ);
  root.scale.setScalar(tuning.scale);
}

function resolveCashierArmaturePose(tuning: CashierPoseTuning) {
  return {
    shoulderX: tuning.shoulderX + tuning.shoulderSpread,
    shoulderY: tuning.shoulderY - tuning.shoulderDrop,
    shoulderZ: tuning.shoulderZ + tuning.shoulderBack,
    elbowX: tuning.elbowX + tuning.shoulderSpread * 0.18,
    elbowY: tuning.elbowY - tuning.elbowDrop - tuning.upperArmDown * 0.016,
    elbowZ: tuning.elbowZ + tuning.elbowBack + tuning.shoulderBack * 0.36,
    shoulderRotX: tuning.shoulderRotX - tuning.shoulderBack * 0.24,
    shoulderRotY: tuning.shoulderRotY,
    shoulderRotZ: tuning.shoulderRotZ,
    upperArmRotX: tuning.upperArmRotX + tuning.upperArmForward * 0.9,
    upperArmRotY: tuning.upperArmRotY + tuning.upperArmTwist,
    upperArmRotZ: tuning.upperArmRotZ + tuning.upperArmDown * 1.46,
    elbowRotX: tuning.elbowRotX,
    elbowRotY: tuning.elbowRotY + tuning.upperArmTwist * 0.18,
    elbowRotZ: tuning.elbowRotZ + tuning.elbowBend * 1.55 + tuning.upperArmDown * 0.22,
    wristRotZ: tuning.wristRotZ + tuning.wristRelax,
  };
}

function poseCashierAvatar(root: THREE.Object3D, tuning: CashierPoseTuning) {
  const bones = new Map<string, THREE.Bone>();
  root.traverse((object) => {
    if ((object as THREE.Bone).isBone) {
      bones.set(object.name, object as THREE.Bone);
    }
  });
  const basePositions = getCashierBasePositions(root, bones);

  const setRotation = (name: string, x = 0, y = 0, z = 0) => {
    const bone = bones.get(name);
    if (!bone) return;
    bone.rotation.set(x, y, z);
  };

  const offsetBone = (name: string, x = 0, y = 0, z = 0) => {
    const bone = bones.get(name);
    const base = basePositions.get(name);
    if (!bone) return;
    if (base) bone.position.set(base.x + x, base.y + y, base.z + z);
    else bone.position.add(new THREE.Vector3(x, y, z));
  };

  const pose = resolveCashierArmaturePose(tuning);
  offsetBone("Left_shoulder", pose.shoulderX, pose.shoulderY, pose.shoulderZ);
  offsetBone("Right_shoulder", -pose.shoulderX, pose.shoulderY, pose.shoulderZ);
  offsetBone("Left_elbow", pose.elbowX, pose.elbowY, pose.elbowZ);
  offsetBone("Right_elbow", -pose.elbowX, pose.elbowY, pose.elbowZ);
  setRotation("Left_shoulder", pose.shoulderRotX, pose.shoulderRotY, pose.shoulderRotZ);
  setRotation("Right_shoulder", pose.shoulderRotX, -pose.shoulderRotY, -pose.shoulderRotZ);
  setRotation("Left_arm", pose.upperArmRotX, -pose.upperArmRotY, -pose.upperArmRotZ);
  setRotation("Right_arm", pose.upperArmRotX, pose.upperArmRotY, pose.upperArmRotZ);
  setRotation("Left_elbow", pose.elbowRotX, -pose.elbowRotY, -pose.elbowRotZ);
  setRotation("Right_elbow", pose.elbowRotX, pose.elbowRotY, pose.elbowRotZ);
  setRotation("Left_wrist", 0, 0, -pose.wristRotZ);
  setRotation("Right_wrist", 0, 0, pose.wristRotZ);
  setRotation("Spine", 0, 0, 0);
  setRotation("Chest", 0, 0, 0);
  setRotation("Head", 0, 0, 0);
  root.updateMatrixWorld(true);
}

function getCashierBasePositions(root: THREE.Object3D, bones: Map<string, THREE.Bone>): Map<string, THREE.Vector3> {
  if (!(root.userData.cashierBasePositions instanceof Map)) {
    root.userData.cashierBasePositions = new Map<string, THREE.Vector3>();
    bones.forEach((bone, name) => {
      root.userData.cashierBasePositions.set(name, bone.position.clone());
    });
  }
  return root.userData.cashierBasePositions as Map<string, THREE.Vector3>;
}

type MorphableMesh = THREE.Mesh & {
  morphTargetDictionary?: Record<string, number>;
  morphTargetInfluences?: number[];
};

type CashierBlinkController = {
  update: (elapsed: number) => void;
};

function createCashierBlinkController(root: THREE.Object3D): CashierBlinkController | undefined {
  const targets: Array<{ mesh: MorphableMesh; index: number }> = [];
  root.traverse((object) => {
    const mesh = object as MorphableMesh;
    if (!mesh.isMesh || !mesh.morphTargetDictionary || !mesh.morphTargetInfluences) return;
    const closeIndex = mesh.morphTargetDictionary.Fcl_EYE_Close;
    if (typeof closeIndex === "number") targets.push({ mesh, index: closeIndex });
  });

  if (!targets.length) return undefined;

  let blinkStart = -1;
  let blinkRepeats = 1;
  let nextBlinkAt = randomBlinkDelay(0.8);
  const closeDuration = 0.055;
  const holdDuration = 0.028;
  const openDuration = 0.105;
  const blinkGap = 0.08;
  const blinkDuration = closeDuration + holdDuration + openDuration;
  const blinkCycleDuration = blinkDuration + blinkGap;

  const setBlink = (amount: number) => {
    targets.forEach(({ mesh, index }) => {
      if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[index] = amount;
    });
  };

  return {
    update(elapsed) {
      if (blinkStart < 0 && elapsed >= nextBlinkAt) {
        blinkStart = elapsed;
        blinkRepeats = Math.random() < 0.16 ? 2 : 1;
      }

      if (blinkStart < 0) {
        setBlink(0);
        return;
      }

      const sequenceTime = elapsed - blinkStart;
      const blinkIndex = Math.floor(sequenceTime / blinkCycleDuration);
      if (blinkIndex >= blinkRepeats) {
        blinkStart = -1;
        nextBlinkAt = elapsed + randomBlinkDelay();
        setBlink(0);
        return;
      }

      const blinkTime = sequenceTime - blinkIndex * blinkCycleDuration;
      setBlink(blinkAmountAt(blinkTime, closeDuration, holdDuration, openDuration));
    },
  };
}

function blinkAmountAt(time: number, closeDuration: number, holdDuration: number, openDuration: number) {
  if (time < 0) return 0;
  if (time < closeDuration) return easeInOut(time / closeDuration);
  if (time < closeDuration + holdDuration) return 1;
  if (time < closeDuration + holdDuration + openDuration) {
    return 1 - easeInOut((time - closeDuration - holdDuration) / openDuration);
  }
  return 0;
}

function randomBlinkDelay(minimum = 1.9) {
  return minimum + Math.random() * 4.2;
}

function easeInOut(value: number) {
  const t = THREE.MathUtils.clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function createFallbackCharacter(color: number, options: { cashier?: boolean } = {}): THREE.Group {
  const group = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xffcaa8, roughness: 0.58 });
  const clothing = new THREE.MeshStandardMaterial({ color, roughness: 0.72 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b1a15, roughness: 0.62 });
  const apron = new THREE.MeshStandardMaterial({ color: options.cashier ? 0xffefd0 : 0xf7d9bd, roughness: 0.68 });

  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.19, 0.48, 8, 20),
    clothing,
  );
  body.position.y = 0.78;

  const apronPanel = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.34, 0.025), apron);
  apronPanel.position.set(0, 0.8, -0.145);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 28, 28),
    skin,
  );
  head.position.y = 1.25;

  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.145, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.58), dark);
  hair.position.y = 1.285;
  hair.rotation.x = -0.16;

  const eyeMaterial = new THREE.MeshBasicMaterial({ color: 0x21120f });
  const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 10), eyeMaterial);
  leftEye.position.set(-0.045, 1.255, -0.126);
  const rightEye = leftEye.clone();
  rightEye.position.x = 0.045;

  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.006, 0.006), new THREE.MeshBasicMaterial({ color: 0x7c3b35 }));
  mouth.position.set(0, 1.205, -0.132);

  const armMaterial = options.cashier ? clothing : skin;
  const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.34, 6, 12), armMaterial);
  leftArm.position.set(-0.23, 0.84, -0.03);
  leftArm.rotation.z = -0.42;
  const rightArm = leftArm.clone();
  rightArm.position.x = 0.23;
  rightArm.rotation.z = 0.42;

  group.add(body, apronPanel, head, hair, leftEye, rightEye, mouth, leftArm, rightArm);
  return group;
}

function softenMaterial(material: THREE.Material | undefined) {
  if (!material) return;
  if ("roughness" in material) {
    (material as THREE.MeshStandardMaterial).roughness = 0.78;
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}
