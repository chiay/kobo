import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WorkshopStation } from '@kobo/shared';
import type { WorkshopSceneProjection } from './sceneProjection';
import {
  createArtisanSpriteTexture,
  createScrollBoardTexture,
  createTatamiFloorTexture,
} from './pixelTextures';

interface WorkshopStageProps {
  projection: WorkshopSceneProjection;
  expanded?: boolean;
  onSelectStation: (station: WorkshopStation) => void;
  onSelectArtisan: (artisanId: string, activeTaskId: string | null) => void;
}

interface ArtisanMeshEntry {
  sprite: THREE.Sprite;
  textures: [THREE.CanvasTexture, THREE.CanvasTexture];
  targetX: number;
  targetZ: number;
  animState: string;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 2.2;

export function WorkshopStage({
  projection,
  expanded = false,
  onSelectStation,
  onSelectArtisan,
}: WorkshopStageProps) {
  const { t, i18n } = useTranslation();
  const isJa = (i18n.resolvedLanguage || 'en') === 'ja';
  const mountRef = useRef<HTMLDivElement>(null);
  const projectionRef = useRef(projection);
  projectionRef.current = projection;

  const callbacksRef = useRef({ onSelectStation, onSelectArtisan });
  callbacksRef.current = { onSelectStation, onSelectArtisan };

  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const panRef = useRef({ x: 0, z: 0 });
  const cameraSyncRef = useRef<(() => void) | null>(null);

  const handleZoomIn = () => {
    setZoom((prev) => Math.min(MAX_ZOOM, Number((prev + 0.3).toFixed(2))));
  };

  const handleZoomOut = () => {
    setZoom((prev) => Math.max(MIN_ZOOM, Number((prev - 0.3).toFixed(2))));
  };

  const handleResetCamera = () => {
    panRef.current = { x: 0, z: 0 };
    setZoom(1);
    cameraSyncRef.current?.();
  };

  useEffect(() => {
    cameraSyncRef.current?.();
  }, [zoom]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof WebGLRenderingContext === 'undefined') return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#171310');

    const camera = new THREE.OrthographicCamera(-6.2, 6.2, 4.5, -4.5, 0.1, 50);

    const syncCameraAndSize = () => {
      if (!renderer || !container) return;
      const width = Math.max(container.clientWidth || 320, 260);
      const height = Math.max(container.clientHeight || (expanded ? 380 : 230), 180);
      const aspect = width / height;
      const minHalfWidth = 6.2;
      const baseHalfHeight = 4.5;
      const currentZoom = zoomRef.current;
      const halfWidth = Math.max(baseHalfHeight * aspect, minHalfWidth) / currentZoom;
      const halfHeight = halfWidth / aspect;

      camera.left = -halfWidth;
      camera.right = halfWidth;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.position.set(panRef.current.x, 9.5, 9.5 + panRef.current.z);
      camera.lookAt(panRef.current.x, 0, panRef.current.z);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };

    cameraSyncRef.current = syncCameraAndSize;
    syncCameraAndSize();

    const resizeObserver = new ResizeObserver(() => {
      syncCameraAndSize();
    });
    resizeObserver.observe(container);

    // Warm Japanese workshop lighting
    const ambient = new THREE.AmbientLight('#f5e6d3', 1.1);
    scene.add(ambient);

    const dirLight = new THREE.DirectionalLight('#ffedd5', 0.9);
    dirLight.position.set(-4, 10, 6);
    scene.add(dirLight);

    const reviewLanternLight = new THREE.PointLight('#f59e0b', 0.6, 8);
    reviewLanternLight.position.set(4.2, 2.2, -1.6);
    scene.add(reviewLanternLight);

    // Floor
    const floorTex = createTatamiFloorTexture();
    const floorGeo = new THREE.PlaneGeometry(13, 8);
    const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    scene.add(floorMesh);

    const clickableStationMeshes: THREE.Object3D[] = [];
    const disposableGeos: THREE.BufferGeometry[] = [floorGeo];
    const disposableMats: THREE.Material[] = [floorMat];
    const disposableTex: THREE.Texture[] = [floorTex];

    // 1. Scroll Board
    const scrollTex = createScrollBoardTexture();
    disposableTex.push(scrollTex);
    const boardGeo = new THREE.BoxGeometry(2.2, 1.5, 0.25);
    const boardMat = new THREE.MeshStandardMaterial({ map: scrollTex });
    const boardMesh = new THREE.Mesh(boardGeo, boardMat);
    boardMesh.position.set(-4.2, 0.9, -1.8);
    boardMesh.userData = { station: 'scroll_board' as WorkshopStation };
    scene.add(boardMesh);
    clickableStationMeshes.push(boardMesh);
    disposableGeos.push(boardGeo);
    disposableMats.push(boardMat);

    // 2. Workbenches
    const benchGeo = new THREE.BoxGeometry(1.5, 0.7, 0.9);
    const benchMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.85 });
    disposableGeos.push(benchGeo);
    disposableMats.push(benchMat);
    for (const bx of [-1.2, 1.2]) {
      const bench = new THREE.Mesh(benchGeo, benchMat);
      bench.position.set(bx, 0.35, -0.4);
      bench.userData = { station: 'workbenches' as WorkshopStation };
      scene.add(bench);
      clickableStationMeshes.push(bench);
    }

    // 3. Review Counter + Paper Lantern
    const counterGeo = new THREE.BoxGeometry(2.0, 0.9, 1.0);
    const counterMat = new THREE.MeshStandardMaterial({ color: '#44403c', roughness: 0.8 });
    const counterMesh = new THREE.Mesh(counterGeo, counterMat);
    counterMesh.position.set(4.2, 0.45, -1.6);
    counterMesh.userData = { station: 'review_counter' as WorkshopStation };
    scene.add(counterMesh);
    clickableStationMeshes.push(counterMesh);

    const lanternGeo = new THREE.BoxGeometry(0.45, 0.65, 0.45);
    const lanternMat = new THREE.MeshStandardMaterial({
      color: '#fef3c7',
      emissive: '#d97706',
      emissiveIntensity: 0.3,
    });
    const lanternMesh = new THREE.Mesh(lanternGeo, lanternMat);
    lanternMesh.position.set(4.2, 1.45, -1.6);
    lanternMesh.userData = { station: 'review_counter' as WorkshopStation };
    scene.add(lanternMesh);
    clickableStationMeshes.push(lanternMesh);
    disposableGeos.push(counterGeo, lanternGeo);
    disposableMats.push(counterMat, lanternMat);

    // 4. Completed Shelf
    const shelfGeo = new THREE.BoxGeometry(2.0, 1.3, 0.7);
    const shelfMat = new THREE.MeshStandardMaterial({ color: '#134e4a', roughness: 0.8 });
    const shelfMesh = new THREE.Mesh(shelfGeo, shelfMat);
    shelfMesh.position.set(4.2, 0.65, 2.0);
    shelfMesh.userData = { station: 'completed_shelf' as WorkshopStation };
    scene.add(shelfMesh);
    clickableStationMeshes.push(shelfMesh);
    disposableGeos.push(shelfGeo);
    disposableMats.push(shelfMat);

    // Forge spark particles
    const sparkCount = 16;
    const sparkPositions = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount; i++) {
      sparkPositions[i * 3] = (Math.random() - 0.5) * 3.2;
      sparkPositions[i * 3 + 1] = 0.7 + Math.random() * 1.4;
      sparkPositions[i * 3 + 2] = -0.4 + (Math.random() - 0.5) * 0.9;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({ color: '#fbbf24', size: 0.14 });
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    scene.add(sparks);
    disposableGeos.push(sparkGeo);
    disposableMats.push(sparkMat);

    const artisanMeshes = new Map<string, ArtisanMeshEntry>();
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    // Drag-to-pan vs tap-to-inspect
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let movedDist = 0;

    const handlePointerDown = (event: PointerEvent) => {
      dragging = true;
      startX = event.clientX;
      startY = event.clientY;
      lastX = event.clientX;
      lastY = event.clientY;
      movedDist = 0;
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!dragging || !renderer) return;
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      movedDist = Math.hypot(event.clientX - startX, event.clientY - startY);

      if (movedDist > 4) {
        const rect = renderer.domElement.getBoundingClientRect();
        const worldPerPxX = (camera.right - camera.left) / Math.max(rect.width, 1);
        const worldPerPxZ = (camera.top - camera.bottom) / Math.max(rect.height, 1);
        panRef.current.x = Math.max(-3.5, Math.min(3.5, panRef.current.x - dx * worldPerPxX));
        panRef.current.z = Math.max(-2.5, Math.min(2.5, panRef.current.z - dy * worldPerPxZ));
        camera.position.set(panRef.current.x, 9.5, 9.5 + panRef.current.z);
        camera.lookAt(panRef.current.x, 0, panRef.current.z);
      }
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (!dragging || !renderer) return;
      dragging = false;
      if (movedDist >= 8) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const spriteObjects = Array.from(artisanMeshes.values()).map((e) => e.sprite);
      const hitSprites = raycaster.intersectObjects(spriteObjects, false);
      if (hitSprites.length > 0) {
        const { artisanId, activeTaskId } = hitSprites[0].object.userData as {
          artisanId: string;
          activeTaskId: string | null;
        };
        callbacksRef.current.onSelectArtisan(artisanId, activeTaskId);
        return;
      }

      const hitStations = raycaster.intersectObjects(clickableStationMeshes, false);
      if (hitStations.length > 0) {
        const { station } = hitStations[0].object.userData as { station: WorkshopStation };
        callbacksRef.current.onSelectStation(station);
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);

    let rafId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();
      const proj = projectionRef.current;

      const activeIds = new Set<string>();
      for (const art of proj.artisans) {
        activeIds.add(art.id);
        let entry = artisanMeshes.get(art.id);
        if (!entry) {
          const t0 = createArtisanSpriteTexture(art.spriteConfig, 0);
          const t1 = createArtisanSpriteTexture(art.spriteConfig, 1);
          const mat = new THREE.SpriteMaterial({ map: t0, transparent: true });
          const sprite = new THREE.Sprite(mat);
          sprite.scale.set(1.15, 1.15, 1);
          sprite.position.set(art.targetX, 0.65, art.targetZ);
          scene.add(sprite);
          entry = {
            sprite,
            textures: [t0, t1],
            targetX: art.targetX,
            targetZ: art.targetZ,
            animState: art.animationState,
          };
          artisanMeshes.set(art.id, entry);
        }
        entry.targetX = art.targetX;
        entry.targetZ = art.targetZ;
        entry.animState = art.animationState;
        entry.sprite.userData = { artisanId: art.id, activeTaskId: art.activeTaskId };

        entry.sprite.position.x += (entry.targetX - entry.sprite.position.x) * 0.08;
        entry.sprite.position.z += (entry.targetZ - entry.sprite.position.z) * 0.08;
        const moving =
          Math.abs(entry.targetX - entry.sprite.position.x) > 0.05 ||
          Math.abs(entry.targetZ - entry.sprite.position.z) > 0.05;

        const mat = entry.sprite.material as THREE.SpriteMaterial;
        mat.opacity = art.animationState === 'offline' ? 0.35 : 1;
        const frameIdx: 0 | 1 =
          moving || art.animationState === 'crafting' || art.animationState === 'celebrating'
            ? Math.floor(elapsed * 4) % 2 === 0
              ? 0
              : 1
            : 0;
        mat.map = entry.textures[frameIdx];
      }

      for (const [id, entry] of artisanMeshes.entries()) {
        if (!activeIds.has(id)) {
          scene.remove(entry.sprite);
          (entry.sprite.material as THREE.SpriteMaterial).dispose();
          entry.textures[0].dispose();
          entry.textures[1].dispose();
          artisanMeshes.delete(id);
        }
      }

      if (proj.reviewLanternLit) {
        const pulse = 1.6 + Math.sin(elapsed * 5) * 0.7;
        reviewLanternLight.intensity = pulse;
        lanternMat.emissiveIntensity = 1.2 + Math.sin(elapsed * 5) * 0.4;
      } else {
        reviewLanternLight.intensity = 0.25;
        lanternMat.emissiveIntensity = 0.15;
      }

      const hasCrafting = proj.stations.workbenches.count > 0;
      sparks.visible = hasCrafting;
      if (hasCrafting) {
        const posAttr = sparkGeo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < sparkCount; i++) {
          let y = posAttr.getY(i) + 0.025;
          if (y > 2.2) y = 0.7;
          posAttr.setY(i, y);
        }
        posAttr.needsUpdate = true;
      }

      renderer!.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      cameraSyncRef.current = null;
      renderer?.domElement.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      for (const entry of artisanMeshes.values()) {
        (entry.sprite.material as THREE.SpriteMaterial).dispose();
        entry.textures[0].dispose();
        entry.textures[1].dispose();
      }
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
      for (const t of disposableTex) t.dispose();
      renderer?.dispose();
    };
  }, [expanded]);

  const stationList = Object.values(projection.stations);

  return (
    <section
      aria-label={t('stage.ariaLabel')}
      className="overflow-hidden rounded-xl border border-stone-800 bg-stone-900/70 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-200">
            {t('stage.heading')}
          </h2>
          {projection.reviewLanternLit && (
            <span className="rounded-full border border-amber-500/70 bg-amber-950/80 px-2 py-0.5 text-[11px] font-medium text-amber-300">
              {t('stage.reviewLanternLit', { count: projection.stations.review_counter.count })}
            </span>
          )}
        </div>

        <div className="flex max-w-full gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
          {stationList.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => onSelectStation(st.id)}
              className={`shrink-0 rounded-md border px-2 py-1 text-xs transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                st.id === 'review_counter' && st.lanternLit
                  ? 'border-amber-500 bg-amber-950/70 text-amber-200'
                  : 'border-stone-700 bg-stone-950/80 text-stone-300 hover:border-amber-500/60'
              }`}
            >
              {t(`station.${st.id}`)}
              {!isJa && (
                <span className="hidden sm:inline">
                  {' '}
                  (<span lang="ja">{st.japaneseLabel}</span>)
                </span>
              )}
              : <strong className="font-mono">{st.count}</strong>
            </button>
          ))}
        </div>
      </div>

      <div className="relative">
        <div
          ref={mountRef}
          className={`w-full bg-stone-950 ${expanded ? 'h-[340px] sm:h-[440px]' : 'h-[220px] sm:h-[260px]'}`}
        />

        {/* Camera Zoom / Reset Controls for Touch & Narrow Viewports */}
        <div
          role="group"
          aria-label={t('stage.cameraControlsAria')}
          className="absolute right-2 top-2 flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-950/85 p-1 backdrop-blur"
        >
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label={t('stage.zoomInAria')}
            className="inline-flex items-center justify-center rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label={t('stage.zoomOutAria')}
            className="inline-flex items-center justify-center rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleResetCamera}
            aria-label={t('stage.resetCameraAria')}
            className="inline-flex items-center justify-center rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Interactive Artisan Floor Overlay & Live Status Speech Bubbles */}
        {projection.artisans.length > 0 && (
          <div
            aria-label={t('stage.activeArtisansAria')}
            className="flex flex-wrap gap-2 border-t border-stone-800/80 bg-stone-950/90 px-3 py-2.5 sm:px-4"
          >
            {projection.artisans.map((art) => (
              <button
                key={art.id}
                type="button"
                onClick={() => onSelectArtisan(art.id, art.activeTaskId)}
                className="flex items-center gap-2 rounded-lg border border-stone-800 bg-stone-900/90 px-2.5 py-1.5 text-left text-xs hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-amber-400"
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-3.5 w-3.5 shrink-0 rounded-sm border"
                  style={{
                    backgroundColor: art.spriteConfig.primaryColor,
                    borderColor: art.spriteConfig.accentColor,
                  }}
                />
                <span className="font-medium text-stone-100">{art.name}</span>
                <span className="font-mono text-[11px] text-stone-400">
                  [{t(`animState.${art.animationState}`)}]
                </span>
                {art.speechBubble && (
                  <span className="max-w-44 truncate rounded bg-amber-950/80 px-1.5 py-0.5 text-[11px] text-amber-200 sm:max-w-52">
                    “{art.speechBubble}”
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
