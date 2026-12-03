import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Box, Grid, Pause, Play, RotateCcw, RefreshCw, Sparkles } from "lucide-react";
import { readBinaryFile } from "../types/tauri";

interface GlbViewerPaneProps {
  filePath: string;
  fileName: string;
}

interface ModelStats {
  meshes: number;
  triangles: number;
  animations: number;
  bytes: number;
}

export function GlbViewerPane({ filePath, fileName }: GlbViewerPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<ModelStats | null>(null);

  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [playingAnim, setPlayingAnim] = useState(true);
  const [resetNonce, setResetNonce] = useState(0);

  const modelRef = useRef<THREE.Object3D | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const defaultCamPosRef = useRef<THREE.Vector3>(new THREE.Vector3(2.5, 1.8, 3.2));
  const playingAnimRef = useRef(playingAnim);
  playingAnimRef.current = playingAnim;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;

    setLoading(true);
    setError(null);
    setStats(null);

    const scene = new THREE.Scene();
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 2000);
    camera.position.copy(defaultCamPosRef.current);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 1.6;
    controlsRef.current = controls;

    // Studio 3-point + hemisphere lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
    keyLight.position.set(5, 8, 6);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.85);
    fillLight.position.set(-6, 3, -4);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(0, -4, -6);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(10, 20, 0x38bdf8, 0x1e293b);
    grid.visible = showGrid;
    scene.add(grid);
    gridRef.current = grid;

    let mixer: THREE.AnimationMixer | null = null;
    const clock = new THREE.Clock();

    const loadModel = async () => {
      try {
        const bytes = await readBinaryFile(filePath);
        if (disposed) return;

        const buffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        ) as ArrayBuffer;

        const loader = new GLTFLoader();
        loader.parse(
          buffer,
          "",
          (gltf) => {
            if (disposed) return;

            const root = gltf.scene || gltf.scenes[0];
            if (!root) {
              setError("No 3D scene found inside model.");
              setLoading(false);
              return;
            }

            // Center and scale model nicely
            const box = new THREE.Box3().setFromObject(root);
            const size = box.getSize(new THREE.Vector3());
            const center = box.getCenter(new THREE.Vector3());

            root.position.sub(center);
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            const scale = 2.4 / maxDim;
            root.scale.multiplyScalar(scale);

            // Place bottom near grid y = 0
            const scaledBox = new THREE.Box3().setFromObject(root);
            root.position.y -= scaledBox.min.y;

            let meshes = 0;
            let triangles = 0;
            root.traverse((obj) => {
              if (obj instanceof THREE.Mesh) {
                meshes++;
                const geom = obj.geometry;
                if (geom.index) {
                  triangles += Math.round(geom.index.count / 3);
                } else if (geom.attributes?.position) {
                  triangles += Math.round(geom.attributes.position.count / 3);
                }
              }
            });

            scene.add(root);
            modelRef.current = root;

            if (gltf.animations.length > 0) {
              mixer = new THREE.AnimationMixer(root);
              for (const clip of gltf.animations) {
                mixer.clipAction(clip).play();
              }
            }

            const fitPos = new THREE.Vector3(2.4, 1.7, 3.0);
            defaultCamPosRef.current.copy(fitPos);
            camera.position.copy(fitPos);
            controls.target.set(0, (scaledBox.max.y - scaledBox.min.y) * 0.45, 0);
            controls.update();

            setStats({
              meshes,
              triangles,
              animations: gltf.animations.length,
              bytes: bytes.byteLength,
            });
            setLoading(false);
          },
          (err) => {
            if (disposed) return;
            setError(err instanceof Error ? err.message : "Failed to parse GLB/glTF model.");
            setLoading(false);
          }
        );
      } catch (err) {
        if (disposed) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    };

    void loadModel();

    const animate = () => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(animate);
      const dt = clock.getDelta();
      if (mixer && playingAnimRef.current) {
        mixer.update(dt);
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      if (modelRef.current) {
        modelRef.current.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry?.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              m?.dispose();
            }
          }
        });
      }
      renderer.dispose();
      modelRef.current = null;
      gridRef.current = null;
      controlsRef.current = null;
      cameraRef.current = null;
    };
  }, [filePath, resetNonce]);

  useEffect(() => {
    if (!modelRef.current) return;
    modelRef.current.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && "wireframe" in m) {
            (m as THREE.MeshStandardMaterial).wireframe = wireframe;
          }
        }
      }
    });
  }, [wireframe]);

  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.visible = showGrid;
    }
  }, [showGrid]);

  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  const resetCamera = () => {
    if (cameraRef.current && controlsRef.current) {
      cameraRef.current.position.copy(defaultCamPosRef.current);
      controlsRef.current.target.set(0, 0.8, 0);
      controlsRef.current.update();
    }
  };

  return (
    <div className="h-full w-full flex flex-col relative overflow-hidden">
      {/* Toolbar */}
      <div
        className="h-10 px-3 border-b flex items-center justify-between gap-2 shrink-0 text-[12px]"
        style={{ borderColor: "var(--line)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Box className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
          <span className="font-medium truncate" style={{ color: "var(--text-primary)" }}>
            {fileName}
          </span>
          {stats && (
            <span className="hidden sm:inline mono-font text-[11px]" style={{ color: "var(--text-muted)" }}>
              · {stats.meshes} meshes · {stats.triangles.toLocaleString()} tris ·{" "}
              {(stats.bytes / 1024).toFixed(1)} KB
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {stats && stats.animations > 0 && (
            <button
              type="button"
              onClick={() => setPlayingAnim((v) => !v)}
              title={playingAnim ? "Pause animation" : "Play animation"}
              className="h-7 px-2 rounded-md border flex items-center gap-1 hover:bg-[var(--hover)] cursor-pointer"
              style={{
                borderColor: "var(--line)",
                color: playingAnim ? "var(--accent)" : "var(--text-muted)",
              }}
            >
              {playingAnim ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              <span>{playingAnim ? "Anim" : "Paused"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setWireframe((v) => !v)}
            title="Toggle wireframe"
            className="h-7 px-2 rounded-md border hover:bg-[var(--hover)] cursor-pointer"
            style={{
              borderColor: wireframe ? "var(--accent-border)" : "var(--line)",
              color: wireframe ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            Wireframe
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title="Toggle floor grid"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{
              borderColor: showGrid ? "var(--accent-border)" : "var(--line)",
              color: showGrid ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            <Grid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setAutoRotate((v) => !v)}
            title="Auto rotate"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{
              borderColor: autoRotate ? "var(--accent-border)" : "var(--line)",
              color: autoRotate ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={resetCamera}
            title="Reset camera"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setResetNonce((n) => n + 1)}
            title="Reload model"
            className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-[var(--hover)] cursor-pointer"
            style={{ borderColor: "var(--line)", color: "var(--text-muted)" }}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 3D Canvas */}
      <div className="flex-1 min-h-0 relative">
        <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
        {loading && (
          <div
            className="absolute inset-0 flex items-center justify-center text-[12px]"
            style={{ color: "var(--text-muted)" }}
          >
            Loading 3D model…
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div
              className="max-w-md p-4 rounded-xl border text-[12px]"
              style={{
                borderColor: "var(--line)",
                background: "var(--surface-card)",
                color: "#f87171",
              }}
            >
              {error}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
