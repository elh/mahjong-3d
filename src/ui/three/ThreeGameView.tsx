import { OrbitControls } from "@react-three/drei";
import type { Dpr } from "@react-three/fiber";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  type ContactForcePayload,
  CuboidCollider,
  Physics,
  type RapierRigidBody,
  RigidBody,
  useBeforePhysicsStep,
  type RigidBodyProps,
} from "@react-three/rapier";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import type { GameEvent } from "../../sim/events";
import type { ReplayState } from "../../sim/replay";
import type { PlayerId } from "../../sim/state";
import type { TileInstance } from "../../sim/tiles";
import {
  postScreenSaverDiagnostic,
  screenSaverFrameEventName,
  screenSaverFrameTimestampFromEvent,
} from "../screenSaverSurface";
import {
  infiniteRoundFlipDurationMs,
  infiniteRoundFlipPrepMs,
} from "../infinitePlayback";
import { allTileImageUrls } from "../tileImages";
import { SceneTransitionOverlay } from "./SceneTransitionOverlay";
import {
  createTableFlipSettings,
  createTableFlipTilePhysics,
  type TableFlipSettings,
  type TableFlipTilePhysics,
  tableFlipOriginPlayer,
} from "./tableFlip";
import {
  createThreeTableLayout,
  discardFlightSeconds,
  considerationSeconds,
  type TileAnimation,
  playerForward,
  playerRight,
  railHeight,
  railWidth,
  tableHalfSize,
  tableSlabDepth,
  type TilePlacement,
  tileSize,
  type Vec3,
} from "./tableLayout";
import { cameraTarget, frameTableFlip, verticalFov } from "./tableCamera";
import { MorningRoom, TableSurface } from "./MorningRoom";
import {
  type DaylightSettings as LightingDebugSettings,
  morningLight as defaultLightingDebugSettings,
} from "./morningMaterials";
import { createFaceAtlas, TileBlock } from "./TileBatch";
import {
  defaultVisualDebugSettings,
  type VisualDebugSettings,
} from "./visualSettings";

declare const __DEBUG_MODE_ENABLED__: boolean;

const loadedDiscardSettlingMs = 180;
const enableTileCollisionSound = false;
const showThreeDebugPanel = __DEBUG_MODE_ENABLED__;
const tileSoundCooldownMs = 62;
const tileTextureLoadTimeoutMs = 2500;
const sceneRevealFallbackMs = tileTextureLoadTimeoutMs + 500;
const flipTimeStep = 1 / 90;

const rapierRigidBodyType = {
  dynamic: 0,
  kinematicPosition: 2,
} as const;

type CameraPreset = {
  position: Vec3;
  fov: number;
  minDistance: number;
  maxDistance: number;
  minPolarAngle: number;
  maxPolarAngle: number;
  target: Vec3;
};

const cameraPresets = {
  desktop: {
    position: [-2.68, 6.65, 7.79],
    fov: 43,
    minDistance: 5.6,
    maxDistance: 10.4,
    minPolarAngle: Math.PI / 4.2,
    maxPolarAngle: Math.PI / 2.35,
    target: cameraTarget,
  },
  narrow: {
    position: [-2.68, 6.65, 7.79],
    fov: 46,
    minDistance: 8.2,
    maxDistance: 14.2,
    minPolarAngle: Math.PI / 4.6,
    maxPolarAngle: Math.PI / 2.6,
    target: cameraTarget,
  },
  mobilePortrait: {
    position: [-2.3, 12.3, 8.3],
    fov: 52,
    minDistance: 10,
    maxDistance: 17.5,
    minPolarAngle: Math.PI / 5.8,
    maxPolarAngle: Math.PI / 3,
    target: cameraTarget,
  },
} satisfies Record<string, CameraPreset>;

type TilePose = {
  position: Vec3;
  rotation: Vec3;
};

type TileTextureEntry = {
  texture?: THREE.Texture;
  isLoading: boolean;
  didFail?: boolean;
  listeners: Set<(texture: THREE.Texture | undefined) => void>;
};

const tileTextureCache = new Map<string, TileTextureEntry>();
const centerTableMarkTextureEntry: TileTextureEntry = {
  isLoading: false,
  listeners: new Set(),
};
let centerTableFallbackMarkTexture: THREE.CanvasTexture | undefined;
const centerTableMarkUrl = `${import.meta.env.BASE_URL ?? "/"}marks/huang.svg`;
let tileAudioContext: AudioContext | undefined;
let lastTileSoundAt = 0;
type FlickDebugSettings = {
  force: number;
  lift: number;
  spin: number;
  tableFriction: number;
  tileFriction: number;
  linearDamping: number;
  angularDamping: number;
};

type SoundDebugSettings = {
  volume: number;
  chink: number;
  ring: number;
  sustain: number;
  minSpeed: number;
};

type TableFlipDebugSettings = {
  prepDelayMs: number;
  flipDurationSeconds: number;
  resetDelayMs: number;
  flipRange: number;
  releaseAt: number;
  variability: number;
  tableLift: number;
  tableSlide: number;
  tileImpulse: number;
  tileLift: number;
  tileSpin: number;
  tileDamping: number;
};

const defaultFlickDebugSettings: FlickDebugSettings = {
  force: 1.5,
  lift: 1,
  spin: 5.4,
  tableFriction: 1.35,
  tileFriction: 1.2,
  linearDamping: 1.05,
  angularDamping: 0.85,
};

const defaultSoundDebugSettings: SoundDebugSettings = {
  volume: 17,
  chink: 1.45,
  ring: 1.55,
  sustain: 1.25,
  minSpeed: 0.04,
};

const defaultTableFlipDebugSettings: TableFlipDebugSettings = {
  prepDelayMs: infiniteRoundFlipPrepMs,
  flipDurationSeconds: infiniteRoundFlipDurationMs / 1000,
  resetDelayMs: 4000,
  flipRange: 1.8,
  releaseAt: 0.6,
  variability: 2,
  tableLift: 0.28,
  tableSlide: 0.32,
  tileImpulse: 0.45,
  tileLift: 0.6,
  tileSpin: 0.45,
  tileDamping: 0.9,
};

type ThreeGameViewProps = {
  still?: { camera: CameraPreset; tiles: TilePlacement[] };
  replay: ReplayState;
  previousReplay: ReplayState | undefined;
  currentEvent: GameEvent | undefined;
  nextEvent: GameEvent | undefined;
  eventIndex: number;
  roundKey: string;
  loading?: boolean;
  simulatorMode?: boolean;
  cameraAutoRotate?: boolean;
  cameraUserControlled?: boolean;
  onCameraUserControlChange?: (isUserControlled: boolean) => void;
  renderPaused?: boolean;
  playbackPaused?: boolean;
  renderDpr?: Dpr;
  shadowMapSize?: number;
  pointerControlsEnabled?: boolean;
  audioEnabled?: boolean;
  sceneReadyMode?: "raf" | "timer";
  screenSaverFrameDriver?: boolean;
  screenSaverPreview?: boolean;
  animateDaylight?: boolean;
  allowInitialRenderWhilePaused?: boolean;
  preserveSceneOnRoundChange?: boolean;
  tableFlipDebug?: boolean;
  tableFlipTransitionKey?: string;
  onTableFlipPreviewTransition?: (delayMs: number) => void;
  sceneTransitionOverlayActive?: boolean;
  onSceneReady?: (roundKey: string) => void;
  onSceneRevealed?: (roundKey: string) => void;
};

export function ThreeGameView({
  still,
  replay,
  previousReplay,
  currentEvent,
  nextEvent,
  eventIndex,
  roundKey,
  loading = false,
  simulatorMode = false,
  cameraAutoRotate = true,
  cameraUserControlled,
  onCameraUserControlChange,
  renderPaused = false,
  playbackPaused = false,
  renderDpr = [1, 1.75],
  shadowMapSize = 2048,
  pointerControlsEnabled = true,
  audioEnabled = true,
  sceneReadyMode = "raf",
  screenSaverFrameDriver = false,
  screenSaverPreview = false,
  animateDaylight = false,
  allowInitialRenderWhilePaused = false,
  preserveSceneOnRoundChange = false,
  tableFlipDebug = false,
  tableFlipTransitionKey,
  onTableFlipPreviewTransition,
  sceneTransitionOverlayActive = false,
  onSceneReady,
  onSceneRevealed,
}: ThreeGameViewProps) {
  const [flickDebug, setFlickDebug] = useState(defaultFlickDebugSettings);
  const [lightingDebug, setLightingDebug] = useState(
    defaultLightingDebugSettings,
  );
  const [soundDebug, setSoundDebug] = useState(defaultSoundDebugSettings);
  const [visualDebug, setVisualDebug] = useState(defaultVisualDebugSettings);
  const [tableFlipDebugSettings, setTableFlipDebugSettings] = useState(
    defaultTableFlipDebugSettings,
  );
  const [sceneReady, setSceneReady] = useState(false);
  const [sceneContentReady, setSceneContentReady] = useState(false);
  const [sceneRevealFallbackElapsed, setSceneRevealFallbackElapsed] =
    useState(false);
  const [hasSceneBeenVisible, setHasSceneBeenVisible] = useState(false);
  const [tableFlipRun, setTableFlipRun] = useState(0);
  const [tableFlipPhysicsKey, setTableFlipPhysicsKey] = useState(0);
  const [tableFlipSnapshot, setTableFlipSnapshot] = useState<
    TableFlipTilePhysics[] | undefined
  >();
  const [isTableFlipMotionActive, setIsTableFlipMotionActive] = useState(false);
  const [isTableFlipResetting, setIsTableFlipResetting] = useState(false);
  const [internalCameraUserControlled, setInternalCameraUserControlled] =
    useState(false);
  const responsivePreset = useResponsiveCameraPreset();
  const cameraPreset = still?.camera ?? responsivePreset;
  const initialEventIndexRef = useRef(eventIndex);
  const lastRoundKeyRef = useRef(roundKey);
  const preserveSceneOnRoundChangeRef = useRef(preserveSceneOnRoundChange);
  const tableFlipRoundKeyRef = useRef(roundKey);
  const lastTableFlipTransitionKeyRef = useRef<string | undefined>(undefined);
  const reportedSceneReadyRoundRef = useRef<string | undefined>(undefined);
  const tableFlipDelayTimeoutRef = useRef<number | undefined>(undefined);
  const tableFlipResetFrameRef = useRef<number | undefined>(undefined);
  const animatedTileHandoffsRef = useRef(new Map<string, () => void>());
  const discardPoseByTileIdRef = useRef(new Map<string, TilePose>());
  const renderedTilePoseByTileIdRef = useRef(new Map<string, TilePose>());
  const roundChanged = roundKey !== lastRoundKeyRef.current;
  const tableFlipEnabled = tableFlipDebug || tableFlipSnapshot !== undefined;
  preserveSceneOnRoundChangeRef.current = preserveSceneOnRoundChange;
  if (roundChanged) {
    lastRoundKeyRef.current = roundKey;
    initialEventIndexRef.current = eventIndex;
    discardPoseByTileIdRef.current.clear();
    renderedTilePoseByTileIdRef.current.clear();
  }
  const isCameraUserControlled =
    cameraUserControlled ?? internalCameraUserControlled;
  const markSceneReady = useCallback(() => setSceneReady(true), []);
  const markSceneContentReady = useCallback(
    () => setSceneContentReady(true),
    [],
  );
  const setIsCameraUserControlled = useCallback(
    (isUserControlled: boolean) => {
      if (cameraUserControlled === undefined) {
        setInternalCameraUserControlled(isUserControlled);
      }
      onCameraUserControlChange?.(isUserControlled);
    },
    [cameraUserControlled, onCameraUserControlChange],
  );
  const layout = useMemo(
    () =>
      still
        ? { tiles: still.tiles, animations: [] }
        : createThreeTableLayout(
            replay,
            currentEvent,
            previousReplay,
            nextEvent,
          ),
    [still, replay, currentEvent, previousReplay, nextEvent],
  );
  const requiredTileTextureUrls = useMemo(() => allTileImageUrls(), []);
  const tileFacesReady = useTileTexturesReady(requiredTileTextureUrls);
  const centerTableMarkReady = useCenterTableMarkReady();
  const centerMark = useCenterTableMarkTexture();
  const atlas = useMemo(
    () =>
      tileFacesReady
        ? createFaceAtlas(
            (url) =>
              tileTextureCache.get(url)?.texture?.image as
                | CanvasImageSource
                | undefined,
          )
        : undefined,
    [tileFacesReady],
  );
  useEffect(() => () => atlas?.dispose(), [atlas]);
  const sceneReadinessComplete =
    sceneReady && sceneContentReady && tileFacesReady && centerTableMarkReady;
  const sceneVisible =
    (sceneReadinessComplete || sceneRevealFallbackElapsed) &&
    !roundChanged &&
    !loading;
  const effectiveRenderPaused =
    renderPaused && (!allowInitialRenderWhilePaused || hasSceneBeenVisible);
  const canvasFrameloop =
    screenSaverFrameDriver || effectiveRenderPaused
      ? "never"
      : playbackPaused
        ? "demand"
        : "always";
  const isTerminalRevealEvent =
    currentEvent?.type === "winDeclared" ||
    currentEvent?.type === "drawDeclared";
  // Keep the current animation alive across camera, overlay and resize updates.
  const animations =
    sceneVisible &&
    (!tableFlipEnabled ||
      eventIndex !== initialEventIndexRef.current ||
      isTerminalRevealEvent)
      ? layout.animations
      : [];
  const renderedAnimations = animations.map((animation) => {
    if (animation.motion !== "claimToss") {
      return animation;
    }
    const discardPose = discardPoseByTileIdRef.current.get(animation.tile.id);
    if (!discardPose) {
      return animation;
    }
    return {
      ...animation,
      from: discardPose.position,
      fromRotation: discardPose.rotation,
      via: animation.via
        ? {
            ...animation.via,
            position: discardPickupControlPoint(
              discardPose.position,
              animation.to,
              animation.via.position[1],
            ),
          }
        : animation.via,
    };
  });
  const animatedTileIds = new Set(
    renderedAnimations.map((animation) => animation.tile.id),
  );
  const flickByTileId = new Map(
    renderedAnimations
      .filter((animation) => animation.flick)
      .map((animation) => [animation.tile.id, animation.flick!]),
  );
  const nonPhysicsAnimatedTileIds = new Set(
    renderedAnimations
      .filter((animation) => !animation.flick)
      .map((animation) => animation.tile.id),
  );
  const visibleTiles = layout.tiles.filter(
    (placement) => !animatedTileIds.has(placement.tile.id),
  );
  const staticTiles = visibleTiles.filter((placement) => !placement.physics);
  const discardTiles = layout.tiles.filter(
    (placement) =>
      placement.physics && !nonPhysicsAnimatedTileIds.has(placement.tile.id),
  );
  const tableFlipSettings = useMemo(
    () =>
      createTableFlipSettings(roundKey, {
        originPlayer: tableFlipOriginPlayerFromEvent(roundKey, currentEvent),
        variability: tableFlipDebugSettings.variability,
      }),
    [currentEvent, roundKey, tableFlipDebugSettings.variability],
  );
  const isTableFlipped = tableFlipSnapshot !== undefined;
  const isTableFlipPhysicsPaused =
    tableFlipEnabled &&
    ((isTableFlipped && !isTableFlipMotionActive) || isTableFlipResetting);
  const playContactSound = useMemo(
    () => createContactSoundHandler(soundDebug),
    [soundDebug],
  );
  const registerAnimatedTileHandoff = useCallback(
    (handoffKey: string, hideAnimatedTile: (() => void) | undefined) => {
      if (hideAnimatedTile) {
        animatedTileHandoffsRef.current.set(handoffKey, hideAnimatedTile);
        return;
      }
      animatedTileHandoffsRef.current.delete(handoffKey);
    },
    [],
  );
  const hideAnimatedTileForHandoff = useCallback((handoffKey: string) => {
    animatedTileHandoffsRef.current.get(handoffKey)?.();
  }, []);
  const recordDiscardPose = useCallback((tileId: string, pose: TilePose) => {
    discardPoseByTileIdRef.current.set(tileId, pose);
  }, []);
  const recordRenderedTilePose = useCallback(
    (tileId: string, pose: TilePose | undefined) => {
      if (pose) {
        renderedTilePoseByTileIdRef.current.set(tileId, pose);
        return;
      }
      renderedTilePoseByTileIdRef.current.delete(tileId);
    },
    [],
  );
  const startTableFlip = useCallback(() => {
    if (tableFlipDelayTimeoutRef.current !== undefined) {
      window.clearTimeout(tableFlipDelayTimeoutRef.current);
      tableFlipDelayTimeoutRef.current = undefined;
    }
    if (tableFlipResetFrameRef.current !== undefined) {
      window.cancelAnimationFrame(tableFlipResetFrameRef.current);
      tableFlipResetFrameRef.current = undefined;
    }
    setIsTableFlipResetting(false);
    setIsTableFlipMotionActive(false);
    const poseByTileId = renderedTilePoseByTileIdRef.current;
    const flipPlacements = layout.tiles.map((placement) => {
      const pose = replay.ended
        ? placement.physics
          ? (discardPoseByTileIdRef.current.get(placement.tile.id) ??
            poseByTileId.get(placement.tile.id))
          : undefined
        : (poseByTileId.get(placement.tile.id) ??
          discardPoseByTileIdRef.current.get(placement.tile.id));
      return pose ? { ...placement, ...pose } : placement;
    });
    setTableFlipSnapshot(
      createTableFlipTilePhysics(flipPlacements, roundKey, {
        variability: tableFlipDebugSettings.variability,
      }),
    );
    setTableFlipRun((run) => run + 1);
    if (screenSaverFrameDriver) {
      setIsTableFlipMotionActive(true);
      return;
    }

    tableFlipDelayTimeoutRef.current = window.setTimeout(() => {
      tableFlipDelayTimeoutRef.current = undefined;
      setIsTableFlipMotionActive(true);
    }, tableFlipDebugSettings.prepDelayMs);
  }, [
    layout.tiles,
    replay.ended,
    roundKey,
    screenSaverFrameDriver,
    tableFlipDebugSettings.prepDelayMs,
    tableFlipDebugSettings.variability,
  ]);
  const resetTableFlip = useCallback(() => {
    if (tableFlipDelayTimeoutRef.current !== undefined) {
      window.clearTimeout(tableFlipDelayTimeoutRef.current);
      tableFlipDelayTimeoutRef.current = undefined;
    }
    if (tableFlipResetFrameRef.current !== undefined) {
      window.cancelAnimationFrame(tableFlipResetFrameRef.current);
      tableFlipResetFrameRef.current = undefined;
    }
    setIsTableFlipMotionActive(false);
    setIsTableFlipResetting(true);
    tableFlipResetFrameRef.current = window.requestAnimationFrame(() => {
      tableFlipResetFrameRef.current = undefined;
      setTableFlipSnapshot(undefined);
      setTableFlipPhysicsKey((key) => key + 1);
      setTableFlipRun((run) => run + 1);
      setIsTableFlipResetting(false);
    });
  }, []);
  const previewTableFlipTransition = useCallback(() => {
    startTableFlip();
    onTableFlipPreviewTransition?.(
      tableFlipDebugSettings.prepDelayMs +
        tableFlipDebugSettings.flipDurationSeconds * 1000 +
        tableFlipDebugSettings.resetDelayMs,
    );
  }, [
    onTableFlipPreviewTransition,
    startTableFlip,
    tableFlipDebugSettings.flipDurationSeconds,
    tableFlipDebugSettings.prepDelayMs,
    tableFlipDebugSettings.resetDelayMs,
  ]);

  useEffect(() => {
    if (tableFlipRoundKeyRef.current === roundKey) {
      return;
    }
    tableFlipRoundKeyRef.current = roundKey;
    lastTableFlipTransitionKeyRef.current = undefined;
    setIsTableFlipMotionActive(false);
    setIsTableFlipResetting(false);
    setTableFlipSnapshot(undefined);
    setTableFlipPhysicsKey((key) => key + 1);
  });

  useEffect(() => {
    if (
      tableFlipTransitionKey === undefined ||
      tableFlipTransitionKey === lastTableFlipTransitionKeyRef.current ||
      !sceneVisible ||
      loading
    ) {
      return;
    }
    lastTableFlipTransitionKeyRef.current = tableFlipTransitionKey;
    startTableFlip();
  }, [loading, sceneVisible, startTableFlip, tableFlipTransitionKey]);

  useEffect(
    () => () => {
      if (tableFlipDelayTimeoutRef.current !== undefined) {
        window.clearTimeout(tableFlipDelayTimeoutRef.current);
      }
      if (tableFlipResetFrameRef.current !== undefined) {
        window.cancelAnimationFrame(tableFlipResetFrameRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!audioEnabled || !enableTileCollisionSound) {
      return;
    }

    function unlockAudio() {
      void ensureTileAudioContext()?.resume();
    }

    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, [audioEnabled]);

  useEffect(() => {
    if (!sceneVisible) {
      return;
    }
    setHasSceneBeenVisible(true);
    if (reportedSceneReadyRoundRef.current !== roundKey) {
      reportedSceneReadyRoundRef.current = roundKey;
      onSceneReady?.(roundKey);
    }
  });

  useEffect(() => {
    void roundKey;
    setSceneReady(false);
    setSceneRevealFallbackElapsed(false);
    setHasSceneBeenVisible(false);
    if (!preserveSceneOnRoundChangeRef.current) {
      setInternalCameraUserControlled(false);
    }
  }, [roundKey]);

  useEffect(() => {
    if (loading || sceneReadinessComplete) {
      return;
    }
    const timeout = window.setTimeout(
      () => setSceneRevealFallbackElapsed(true),
      sceneRevealFallbackMs,
    );
    return () => window.clearTimeout(timeout);
  }, [loading, sceneReadinessComplete]);

  useEffect(() => {
    if (!screenSaverFrameDriver) {
      return;
    }
    postScreenSaverDiagnostic(
      `scene readiness ready=${sceneReady} content=${sceneContentReady} tiles=${tileFacesReady} mark=${centerTableMarkReady} fallback=${sceneRevealFallbackElapsed} visible=${sceneVisible}`,
    );
  }, [
    centerTableMarkReady,
    sceneContentReady,
    sceneReady,
    sceneRevealFallbackElapsed,
    sceneVisible,
    screenSaverFrameDriver,
    tileFacesReady,
  ]);

  return (
    <section className="three-viewer" aria-label="3D autonomous game viewer">
      {showThreeDebugPanel ? (
        <ThreeDebugPanel
          flickSettings={flickDebug}
          lightingSettings={lightingDebug}
          soundSettings={soundDebug}
          visualSettings={visualDebug}
          onFlickChange={setFlickDebug}
          onLightingChange={setLightingDebug}
          onSoundChange={setSoundDebug}
          onVisualChange={setVisualDebug}
        />
      ) : null}
      {tableFlipDebug ? (
        <>
          <fieldset
            className="table-flip-controls"
            aria-label="Table flip controls"
          >
            <button
              type="button"
              className="primary-button"
              onClick={startTableFlip}
              disabled={!sceneVisible || isTableFlipped}
            >
              Flip
            </button>
            <button
              type="button"
              onClick={previewTableFlipTransition}
              disabled={
                !sceneVisible ||
                isTableFlipped ||
                onTableFlipPreviewTransition === undefined
              }
            >
              Transition
            </button>
            <button
              type="button"
              onClick={resetTableFlip}
              disabled={!isTableFlipped}
            >
              Reset
            </button>
          </fieldset>
          <TableFlipDebugPanel
            settings={tableFlipDebugSettings}
            onChange={setTableFlipDebugSettings}
          />
        </>
      ) : null}
      <Canvas
        className="three-r3f-canvas"
        frameloop={canvasFrameloop}
        shadows="percentage"
        dpr={renderDpr}
        gl={{
          alpha: false,
          antialias: true,
          powerPreference: "high-performance",
        }}
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 2,
        }}
        camera={{
          position: cameraPreset.position,
          fov: cameraPreset.fov,
          near: 0.1,
          far: 100,
        }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 0.93;
        }}
        onPointerDown={() => {
          if (pointerControlsEnabled) {
            setIsCameraUserControlled(true);
          }
        }}
      >
        {playbackPaused ? <PausedFrameClock /> : null}
        <CameraPresetSync
          preset={cameraPreset}
          orbit={simulatorMode && cameraAutoRotate && !isCameraUserControlled}
        />
        {!sceneReady ? (
          <SceneReadySignal
            key={roundKey}
            ready={
              sceneContentReady &&
              tileFacesReady &&
              centerTableMarkReady &&
              !roundChanged &&
              !loading
            }
            mode={sceneReadyMode}
            onReady={markSceneReady}
          />
        ) : null}
        {screenSaverFrameDriver ? (
          <ScreenSaverFrameDriver active={!effectiveRenderPaused} />
        ) : null}
        <Suspense fallback={null}>
          {atlas ? (
            <MorningRoom
              settings={lightingDebug}
              atlas={atlas}
              seal={
                centerMark ??
                (centerTableMarkTextureEntry.didFail
                  ? centerTableFallbackTexture()
                  : undefined)
              }
              polished={visualDebug.enhancedTileMaterial}
              flipping={isTableFlipMotionActive}
              preview={screenSaverPreview}
              shadowMapSize={shadowMapSize}
              animateDaylight={animateDaylight && !effectiveRenderPaused}
            >
              {!tableFlipEnabled || !isTableFlipMotionActive ? (
                <TableSurface />
              ) : null}
              <Physics
                key={tableFlipEnabled ? tableFlipPhysicsKey : "main"}
                gravity={[0, -9.81, 0]}
                timeStep={tableFlipEnabled ? flipTimeStep : undefined}
                numSolverIterations={tableFlipEnabled ? 10 : undefined}
                numInternalPgsIterations={tableFlipEnabled ? 2 : undefined}
                maxCcdSubsteps={tableFlipEnabled ? 4 : undefined}
                paused={
                  renderPaused || playbackPaused || isTableFlipPhysicsPaused
                }
              >
                {tableFlipEnabled ? (
                  <FlipTable
                    key={tableFlipRun}
                    active={isTableFlipMotionActive}
                    showSurface={isTableFlipMotionActive}
                    settings={tableFlipSettings}
                    debugSettings={tableFlipDebugSettings}
                    tableFriction={flickDebug.tableFriction}
                  />
                ) : (
                  <CuboidCollider
                    position={[0, -tableSlabDepth / 2, 0]}
                    args={[tableHalfSize, tableSlabDepth / 2, tableHalfSize]}
                    friction={flickDebug.tableFriction}
                    restitution={0.02}
                  />
                )}
                {isTableFlipped
                  ? tableFlipSnapshot?.map((tilePhysics) => (
                      <TableFlipPhysicsTile
                        key={`${tableFlipRun}:${tilePhysics.placement.tile.id}`}
                        tilePhysics={tilePhysics}
                        settings={tableFlipDebugSettings}
                        onContactSound={playContactSound}
                        visible
                      />
                    ))
                  : discardTiles.map((placement) => (
                      <DiscardPhysicsTile
                        key={placement.tile.id}
                        placement={
                          flickByTileId.has(placement.tile.id)
                            ? {
                                ...placement,
                                position: flickByTileId.get(placement.tile.id)!
                                  .position,
                                rotation: flickByTileId.get(placement.tile.id)!
                                  .rotation,
                              }
                            : placement
                        }
                        flick={flickByTileId.get(placement.tile.id)}
                        handoffKey={
                          flickByTileId.has(placement.tile.id)
                            ? `${roundKey}:${eventIndex}:${placement.tile.id}`
                            : undefined
                        }
                        settings={flickDebug}
                        onContactSound={playContactSound}
                        onFlickStarted={hideAnimatedTileForHandoff}
                        onPoseChange={recordDiscardPose}
                        visible
                      />
                    ))}
              </Physics>
              <group visible={!isTableFlipped}>
                {staticTiles.map((placement) => (
                  <TileMesh
                    key={placement.tile.id}
                    placement={placement}
                    onPoseChange={recordRenderedTilePose}
                  />
                ))}
                {renderedAnimations.map((animation) => (
                  <AnimatedTile
                    key={`${animation.tile.id}-${eventIndex}`}
                    tile={animation.tile}
                    from={animation.from}
                    to={animation.to}
                    fromRotation={animation.fromRotation}
                    toRotation={animation.toRotation}
                    via={animation.via}
                    drawStaging={animation.drawStaging}
                    flipAxis={animation.flipAxis}
                    faceUp={animation.faceUp}
                    timing={animation.timing}
                    motion={animation.motion}
                    handoffKey={
                      animation.flick
                        ? `${roundKey}:${eventIndex}:${animation.tile.id}`
                        : undefined
                    }
                    registerHandoff={registerAnimatedTileHandoff}
                    onPoseChange={recordRenderedTilePose}
                  />
                ))}
              </group>
              {!sceneContentReady ? (
                <SceneContentReadySignal
                  mode={sceneReadyMode}
                  onReady={markSceneContentReady}
                />
              ) : null}
            </MorningRoom>
          ) : null}
        </Suspense>
        <OrbitControls
          enableRotate={pointerControlsEnabled}
          enableZoom={pointerControlsEnabled}
          enablePan={false}
          enableDamping
          target={cameraPreset.target}
          minDistance={cameraPreset.minDistance}
          maxDistance={cameraPreset.maxDistance}
          maxPolarAngle={cameraPreset.maxPolarAngle}
          minPolarAngle={cameraPreset.minPolarAngle}
        />
      </Canvas>
      <SceneTransitionOverlay
        covered={sceneTransitionOverlayActive || !sceneVisible}
        nativeFrameDriver={screenSaverFrameDriver}
        onRevealed={() => onSceneRevealed?.(roundKey)}
      />
    </section>
  );
}

function SceneContentReadySignal({
  mode,
  onReady,
}: {
  mode: "raf" | "timer";
  onReady: () => void;
}) {
  return <ReadyAfterCommitSignal delayMs={40} mode={mode} onReady={onReady} />;
}

function ReadyAfterCommitSignal({
  delayMs,
  mode,
  onReady,
}: {
  delayMs: number;
  mode: "raf" | "timer";
  onReady: () => void;
}) {
  useEffect(() => {
    let frame: number | undefined;
    let timeout: number | undefined;
    const scheduleReady = () => {
      timeout = window.setTimeout(onReady, delayMs);
    };

    if (mode === "raf") {
      frame = window.requestAnimationFrame(scheduleReady);
    } else {
      scheduleReady();
    }

    return () => {
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame);
      }
      if (timeout !== undefined) {
        window.clearTimeout(timeout);
      }
    };
  }, [delayMs, mode, onReady]);

  return null;
}

function SceneReadySignal({
  ready,
  mode,
  onReady,
}: {
  ready: boolean;
  mode: "raf" | "timer";
  onReady: () => void;
}) {
  const didReportReadyRef = useRef(false);

  useEffect(() => {
    if (!ready) {
      didReportReadyRef.current = false;
      return;
    }
    let frame: number | undefined;
    let timeout: number | undefined;
    const scheduleReady = () => {
      timeout = window.setTimeout(() => {
        if (!didReportReadyRef.current) {
          didReportReadyRef.current = true;
          onReady();
        }
      }, 120);
    };

    if (mode === "raf") {
      frame = window.requestAnimationFrame(scheduleReady);
    } else {
      scheduleReady();
    }

    return () => {
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame);
      }
      if (timeout !== undefined) {
        window.clearTimeout(timeout);
      }
    };
  }, [mode, onReady, ready]);

  return null;
}

function useResponsiveCameraPreset(): CameraPreset {
  const [presetName, setPresetName] = useState<keyof typeof cameraPresets>(() =>
    currentCameraPresetName(),
  );

  useEffect(() => {
    const mobilePortraitQuery = window.matchMedia("(max-aspect-ratio: 4/5)");
    const narrowQuery = window.matchMedia("(max-aspect-ratio: 5/4)");
    const updatePreset = () => setPresetName(currentCameraPresetName());

    updatePreset();
    mobilePortraitQuery.addEventListener("change", updatePreset);
    narrowQuery.addEventListener("change", updatePreset);
    return () => {
      mobilePortraitQuery.removeEventListener("change", updatePreset);
      narrowQuery.removeEventListener("change", updatePreset);
    };
  }, []);

  return cameraPresets[presetName];
}

function currentCameraPresetName(): keyof typeof cameraPresets {
  if (typeof window === "undefined") {
    return "desktop";
  }
  if (window.matchMedia("(max-aspect-ratio: 4/5)").matches) {
    return "mobilePortrait";
  }
  if (window.matchMedia("(max-aspect-ratio: 5/4)").matches) {
    return "narrow";
  }
  return "desktop";
}

function CameraPresetSync({
  preset,
  orbit,
}: {
  preset: CameraPreset;
  orbit: boolean;
}) {
  const { camera, size } = useThree();

  useLayoutEffect(() => {
    camera.position.set(...preset.position);
    camera.lookAt(...preset.target);
  }, [camera, preset]);

  useLayoutEffect(() => {
    if (camera instanceof THREE.PerspectiveCamera) {
      const aspect = size.width / size.height;
      camera.fov = verticalFov(preset.fov, aspect);
      camera.updateProjectionMatrix();
    }
  }, [camera, preset, size.width, size.height]);

  // Drei's stock auto-rotate advances per tick. Drive the orbit in seconds
  // so the native 30 Hz bridge follows the same arc as a browser at 60 Hz.
  useFrame((_, delta) => {
    if (!orbit) return;
    const angle =
      Math.atan2(camera.position.x, camera.position.z) -
      Math.min(0.08, delta) * 0.012;
    const radius = Math.hypot(camera.position.x, camera.position.z);
    camera.position.x = Math.sin(angle) * radius;
    camera.position.z = Math.cos(angle) * radius;
  }, -2);

  return null;
}

// OrbitControls can still request frames for dragging and zooming. Give
// those frames zero elapsed time so tiles, smoke and light stay frozen.
// Fiber restarts its clock when the frame loop returns to "always".
function PausedFrameClock() {
  const clock = useThree((state) => state.clock);
  const frameloop = useThree((state) => state.frameloop);
  useLayoutEffect(() => {
    if (frameloop === "demand") clock.stop();
  }, [clock, frameloop]);
  return null;
}

function ScreenSaverFrameDriver({ active }: { active: boolean }) {
  const advance = useThree((state) => state.advance);

  useEffect(() => {
    if (!active) {
      return;
    }

    const renderFrame = (timestampMs: number) => {
      // R3F's manual frameloop stores clock elapsed time in seconds, while the
      // native bridge and browser Performance API use milliseconds.
      advance(timestampMs / 1000, true);
    };

    const handleNativeFrame = (event: Event) => {
      renderFrame(screenSaverFrameTimestampFromEvent(event, performance.now()));
    };

    renderFrame(performance.now());
    window.addEventListener(screenSaverFrameEventName, handleNativeFrame);
    return () => {
      window.removeEventListener(screenSaverFrameEventName, handleNativeFrame);
    };
  }, [active, advance]);

  return null;
}

function useCenterTableMarkTexture(): THREE.Texture | undefined {
  const [texture, setTexture] = useState(centerTableMarkTextureEntry.texture);

  useEffect(() => {
    const entry = ensureCenterTableMarkLoading();
    entry.listeners.add(setTexture);
    setTexture(entry.texture);

    return () => {
      entry.listeners.delete(setTexture);
    };
  }, []);

  return texture;
}

function useCenterTableMarkReady(): boolean {
  const [isReady, setIsReady] = useState(() => isCenterTableMarkReady());

  useEffect(() => {
    const entry = ensureCenterTableMarkLoading();
    if (isCenterTableMarkReady()) {
      setIsReady(true);
      return;
    }

    const listener = () => setIsReady(isCenterTableMarkReady());
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
    };
  }, []);

  return isReady;
}

function isCenterTableMarkReady(): boolean {
  return (
    centerTableMarkTextureEntry.texture !== undefined ||
    centerTableMarkTextureEntry.didFail === true
  );
}

function ensureCenterTableMarkLoading(): TileTextureEntry {
  const entry = centerTableMarkTextureEntry;
  if (entry.texture || entry.isLoading || entry.didFail) {
    return entry;
  }

  entry.isLoading = true;
  new THREE.TextureLoader().load(
    centerTableMarkUrl,
    (mark) => {
      mark.colorSpace = THREE.SRGBColorSpace;
      mark.anisotropy = 4;
      mark.needsUpdate = true;
      entry.texture = mark;
      entry.isLoading = false;
      for (const listener of entry.listeners) {
        listener(mark);
      }
    },
    undefined,
    () => {
      entry.didFail = true;
      entry.isLoading = false;
      for (const listener of entry.listeners) {
        listener(undefined);
      }
    },
  );
  return entry;
}

function centerTableFallbackTexture(): THREE.CanvasTexture {
  centerTableFallbackMarkTexture ??= createCenterTableFallbackTexture();
  return centerTableFallbackMarkTexture;
}

function createCenterTableFallbackTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext("2d");
  if (context) {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "white";
    context.font =
      '600 292px "Noto Serif CJK TC", "Songti TC", "PingFang TC", serif';
    const glyph = "黃";
    const bounds = context.measureText(glyph);
    context.fillText(
      glyph,
      (canvas.width +
        bounds.actualBoundingBoxLeft -
        bounds.actualBoundingBoxRight) /
        2,
      (canvas.height +
        bounds.actualBoundingBoxAscent -
        bounds.actualBoundingBoxDescent) /
        2,
    );
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export function ThreeDebugPanel({
  flickSettings,
  lightingSettings,
  soundSettings,
  visualSettings,
  onFlickChange,
  onLightingChange,
  onSoundChange,
  onVisualChange,
}: {
  flickSettings: FlickDebugSettings;
  lightingSettings: LightingDebugSettings;
  soundSettings: SoundDebugSettings;
  visualSettings: VisualDebugSettings;
  onFlickChange: (settings: FlickDebugSettings) => void;
  onLightingChange: (settings: LightingDebugSettings) => void;
  onSoundChange: (settings: SoundDebugSettings) => void;
  onVisualChange: (settings: VisualDebugSettings) => void;
}) {
  const [mode, setMode] = useState<"flick" | "lighting" | "sound" | "visual">(
    "visual",
  );

  return (
    <aside className="three-debug-panel" aria-label="3D debug settings">
      <header>
        <span>Debug</span>
        <button
          type="button"
          onClick={() =>
            mode === "flick"
              ? onFlickChange(defaultFlickDebugSettings)
              : mode === "lighting"
                ? onLightingChange(defaultLightingDebugSettings)
                : mode === "visual"
                  ? onVisualChange(defaultVisualDebugSettings)
                  : onSoundChange(defaultSoundDebugSettings)
          }
        >
          Reset
        </button>
      </header>
      <div className="three-debug-tabs" role="tablist" aria-label="Debug mode">
        <button
          type="button"
          className={mode === "visual" ? "active" : ""}
          onClick={() => setMode("visual")}
        >
          Visual
        </button>
        <button
          type="button"
          className={mode === "flick" ? "active" : ""}
          onClick={() => setMode("flick")}
        >
          Flick
        </button>
        <button
          type="button"
          className={mode === "lighting" ? "active" : ""}
          onClick={() => setMode("lighting")}
        >
          Lighting
        </button>
        <button
          type="button"
          className={mode === "sound" ? "active" : ""}
          onClick={() => setMode("sound")}
        >
          Sound
        </button>
      </div>
      {mode === "visual" ? (
        <VisualDebugControls
          settings={visualSettings}
          onChange={onVisualChange}
        />
      ) : mode === "flick" ? (
        <FlickDebugControls settings={flickSettings} onChange={onFlickChange} />
      ) : mode === "lighting" ? (
        <LightingDebugControls
          settings={lightingSettings}
          onChange={onLightingChange}
        />
      ) : (
        <SoundDebugControls settings={soundSettings} onChange={onSoundChange} />
      )}
    </aside>
  );
}

function VisualDebugControls({
  settings,
  onChange,
}: {
  settings: VisualDebugSettings;
  onChange: (settings: VisualDebugSettings) => void;
}) {
  return (
    <DebugControlGroup title="Tile material">
      <DebugToggle
        label="Improved tile material"
        checked={settings.enhancedTileMaterial}
        onChange={(enhancedTileMaterial) =>
          onChange({ ...settings, enhancedTileMaterial })
        }
      />
    </DebugControlGroup>
  );
}

function DebugControlGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="three-debug-group">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function FlickDebugControls({
  settings,
  onChange,
}: {
  settings: FlickDebugSettings;
  onChange: (settings: FlickDebugSettings) => void;
}) {
  return (
    <>
      <DebugSlider
        label="Force"
        value={settings.force}
        min={0.4}
        max={2.6}
        step={0.05}
        onChange={(force) => onChange({ ...settings, force })}
      />
      <DebugSlider
        label="Lift"
        value={settings.lift}
        min={0}
        max={2.4}
        step={0.05}
        onChange={(lift) => onChange({ ...settings, lift })}
      />
      <DebugSlider
        label="Spin"
        value={settings.spin}
        min={0}
        max={2.5}
        step={0.05}
        onChange={(spin) => onChange({ ...settings, spin })}
      />
      <DebugSlider
        label="Table friction"
        value={settings.tableFriction}
        min={0.2}
        max={3}
        step={0.05}
        onChange={(tableFriction) => onChange({ ...settings, tableFriction })}
      />
      <DebugSlider
        label="Tile friction"
        value={settings.tileFriction}
        min={0.2}
        max={3}
        step={0.05}
        onChange={(tileFriction) => onChange({ ...settings, tileFriction })}
      />
      <DebugSlider
        label="Linear damp"
        value={settings.linearDamping}
        min={0}
        max={3}
        step={0.05}
        onChange={(linearDamping) => onChange({ ...settings, linearDamping })}
      />
      <DebugSlider
        label="Angular damp"
        value={settings.angularDamping}
        min={0}
        max={3}
        step={0.05}
        onChange={(angularDamping) => onChange({ ...settings, angularDamping })}
      />
    </>
  );
}

function LightingDebugControls({
  settings,
  onChange,
}: {
  settings: LightingDebugSettings;
  onChange: (settings: LightingDebugSettings) => void;
}) {
  return (
    <>
      <DebugToggle
        label="Studio environment"
        checked={settings.environment}
        onChange={(environment) => onChange({ ...settings, environment })}
      />
      <DebugSlider
        label="Ambient"
        value={settings.ambientIntensity}
        min={0}
        max={1.2}
        step={0.02}
        onChange={(ambientIntensity) =>
          onChange({ ...settings, ambientIntensity })
        }
      />
      <DebugSlider
        label="Fill"
        value={settings.fillIntensity}
        min={0}
        max={1}
        step={0.02}
        onChange={(fillIntensity) => onChange({ ...settings, fillIntensity })}
      />
      <DebugSlider
        label="Lamp"
        value={settings.keyIntensity}
        min={0}
        max={6}
        step={0.05}
        onChange={(keyIntensity) => onChange({ ...settings, keyIntensity })}
      />
      <DebugSlider
        label="Lamp X"
        value={settings.keyX}
        min={-6}
        max={6}
        step={0.1}
        onChange={(keyX) => onChange({ ...settings, keyX })}
      />
      <DebugSlider
        label="Lamp Y"
        value={settings.keyY}
        min={1}
        max={8}
        step={0.1}
        onChange={(keyY) => onChange({ ...settings, keyY })}
      />
      <DebugSlider
        label="Lamp Z"
        value={settings.keyZ}
        min={-6}
        max={6}
        step={0.1}
        onChange={(keyZ) => onChange({ ...settings, keyZ })}
      />
      <DebugSlider
        label="Camera fill"
        value={settings.cameraFillIntensity}
        min={0}
        max={1.5}
        step={0.02}
        onChange={(cameraFillIntensity) =>
          onChange({ ...settings, cameraFillIntensity })
        }
      />
      <DebugSlider
        label="Hand face fill"
        value={settings.handFaceFillIntensity}
        min={0}
        max={1.2}
        step={0.02}
        onChange={(handFaceFillIntensity) =>
          onChange({ ...settings, handFaceFillIntensity })
        }
      />
    </>
  );
}

function SoundDebugControls({
  settings,
  onChange,
}: {
  settings: SoundDebugSettings;
  onChange: (settings: SoundDebugSettings) => void;
}) {
  return (
    <>
      <DebugSlider
        label="Volume"
        value={settings.volume}
        min={0}
        max={30}
        step={0.05}
        onChange={(volume) => onChange({ ...settings, volume })}
      />
      <DebugSlider
        label="Chink"
        value={settings.chink}
        min={0}
        max={2.5}
        step={0.05}
        onChange={(chink) => onChange({ ...settings, chink })}
      />
      <DebugSlider
        label="Ring"
        value={settings.ring}
        min={0}
        max={2.5}
        step={0.05}
        onChange={(ring) => onChange({ ...settings, ring })}
      />
      <DebugSlider
        label="Sustain"
        value={settings.sustain}
        min={0.4}
        max={2.2}
        step={0.05}
        onChange={(sustain) => onChange({ ...settings, sustain })}
      />
      <DebugSlider
        label="Min speed"
        value={settings.minSpeed}
        min={0}
        max={0.2}
        step={0.01}
        onChange={(minSpeed) => onChange({ ...settings, minSpeed })}
      />
    </>
  );
}

function TableFlipDebugPanel({
  settings,
  onChange,
}: {
  settings: TableFlipDebugSettings;
  onChange: (settings: TableFlipDebugSettings) => void;
}) {
  return (
    <aside
      className="three-debug-panel table-flip-debug-panel"
      aria-label="Table flip debug settings"
    >
      <header>
        <span>Table flip</span>
        <button
          type="button"
          onClick={() => onChange(defaultTableFlipDebugSettings)}
        >
          Defaults
        </button>
      </header>
      <DebugSlider
        label="Prep delay ms"
        value={settings.prepDelayMs}
        min={0}
        max={1200}
        step={25}
        onChange={(prepDelayMs) => onChange({ ...settings, prepDelayMs })}
      />
      <DebugSlider
        label="Flip seconds"
        value={settings.flipDurationSeconds}
        min={0.35}
        max={2.6}
        step={0.05}
        onChange={(flipDurationSeconds) =>
          onChange({ ...settings, flipDurationSeconds })
        }
      />
      <DebugSlider
        label="Reset delay ms"
        value={settings.resetDelayMs}
        min={0}
        max={10000}
        step={100}
        onChange={(resetDelayMs) => onChange({ ...settings, resetDelayMs })}
      />
      <DebugSlider
        label="Flip range"
        value={settings.flipRange}
        min={0.35}
        max={2.4}
        step={0.05}
        onChange={(flipRange) => onChange({ ...settings, flipRange })}
      />
      <DebugSlider
        label="Release at"
        value={settings.releaseAt}
        min={0.55}
        max={1}
        step={0.01}
        onChange={(releaseAt) => onChange({ ...settings, releaseAt })}
      />
      <DebugSlider
        label="Variability"
        value={settings.variability}
        min={0}
        max={2.5}
        step={0.05}
        onChange={(variability) => onChange({ ...settings, variability })}
      />
      <DebugSlider
        label="Table lift"
        value={settings.tableLift}
        min={0}
        max={0.8}
        step={0.02}
        onChange={(tableLift) => onChange({ ...settings, tableLift })}
      />
      <DebugSlider
        label="Table slide"
        value={settings.tableSlide}
        min={0}
        max={0.9}
        step={0.02}
        onChange={(tableSlide) => onChange({ ...settings, tableSlide })}
      />
      <DebugSlider
        label="Tile impulse"
        value={settings.tileImpulse}
        min={0}
        max={1.8}
        step={0.05}
        onChange={(tileImpulse) => onChange({ ...settings, tileImpulse })}
      />
      <DebugSlider
        label="Tile lift"
        value={settings.tileLift}
        min={0}
        max={1.8}
        step={0.05}
        onChange={(tileLift) => onChange({ ...settings, tileLift })}
      />
      <DebugSlider
        label="Tile spin"
        value={settings.tileSpin}
        min={0}
        max={1.8}
        step={0.05}
        onChange={(tileSpin) => onChange({ ...settings, tileSpin })}
      />
      <DebugSlider
        label="Tile damping"
        value={settings.tileDamping}
        min={0}
        max={2.5}
        step={0.05}
        onChange={(tileDamping) => onChange({ ...settings, tileDamping })}
      />
    </aside>
  );
}

function DebugSlider({
  label,
  value,
  min,
  max,
  step,
  digits = 2,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  digits?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label>
      <span>
        {label}
        <strong>{value.toFixed(digits)}</strong>
      </span>
      <input
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

function DebugToggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="three-debug-toggle">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
    </label>
  );
}

function ensureTileAudioContext(): AudioContext | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  if (!tileAudioContext) {
    tileAudioContext = new window.AudioContext();
  }
  return tileAudioContext;
}

function createContactSoundHandler(settings: SoundDebugSettings) {
  return (payload: ContactForcePayload) => {
    if (!enableTileCollisionSound) {
      return;
    }

    if (!isTileContact(payload)) {
      return;
    }
    const targetVelocity = payload.target.rigidBody?.linvel();
    const otherVelocity = payload.other.rigidBody?.linvel();
    const relativeSpeed =
      targetVelocity && otherVelocity
        ? Math.hypot(
            targetVelocity.x - otherVelocity.x,
            targetVelocity.y - otherVelocity.y,
            targetVelocity.z - otherVelocity.z,
          )
        : 0;
    playTileContactSound(payload.maxForceMagnitude, relativeSpeed, settings);
  };
}

function isTileContact(payload: ContactForcePayload): boolean {
  return (
    isDiscardTileUserData(payload.target.rigidBody?.userData) &&
    isDiscardTileUserData(payload.other.rigidBody?.userData)
  );
}

function isDiscardTileUserData(
  value: unknown,
): value is { kind: "discardTile"; tileId: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "discardTile"
  );
}

function playTileContactSound(
  forceMagnitude: number,
  relativeSpeed: number,
  settings: SoundDebugSettings,
): void {
  const now = performance.now();
  if (
    now - lastTileSoundAt < tileSoundCooldownMs ||
    forceMagnitude < 0.18 ||
    relativeSpeed < settings.minSpeed
  ) {
    return;
  }

  const context = ensureTileAudioContext();
  if (!context || context.state !== "running") {
    return;
  }

  lastTileSoundAt = now;
  const impact = Math.min(1, Math.max(0, (forceMagnitude - 0.18) / 3.2));
  const start = context.currentTime;
  const duration = (0.16 + impact * 0.08) * settings.sustain;
  const output = context.createDynamicsCompressor();
  output.threshold.setValueAtTime(-10, start);
  output.knee.setValueAtTime(8, start);
  output.ratio.setValueAtTime(8, start);
  output.attack.setValueAtTime(0.001, start);
  output.release.setValueAtTime(0.08, start);
  const browserGain = context.createGain();
  const outputVolume = Math.max(0, settings.volume / 3.5);
  browserGain.gain.setValueAtTime(outputVolume * outputVolume, start);
  output.connect(browserGain);
  browserGain.connect(context.destination);

  const master = context.createGain();
  const driveVolume = Math.min(settings.volume, 12);
  master.gain.setValueAtTime(0.0001, start);
  master.gain.exponentialRampToValueAtTime(
    driveVolume * (0.055 + impact * 0.08),
    start + 0.001,
  );
  master.gain.exponentialRampToValueAtTime(
    driveVolume * (0.018 + impact * 0.025),
    start + 0.026,
  );
  master.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  master.connect(output);

  const noise = context.createBufferSource();
  noise.buffer = acrylicNoiseBuffer(context);
  const highpass = context.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 1250;
  const bandpass = context.createBiquadFilter();
  bandpass.type = "bandpass";
  bandpass.frequency.value =
    (2050 + impact * 1150) * (0.8 + settings.chink * 0.2);
  bandpass.Q.value = 6.5;
  const noiseGain = context.createGain();
  noiseGain.gain.setValueAtTime(settings.chink * (0.12 + impact * 0.18), start);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.008);
  noise.connect(highpass);
  highpass.connect(bandpass);
  bandpass.connect(noiseGain);
  noiseGain.connect(master);
  noise.start(start);
  noise.stop(start + 0.012);

  for (const [frequency, gain, decay] of [
    [240, 0.092, 0.44],
    [480, 0.076, 0.36],
    [960, 0.036, 0.26],
  ] satisfies [number, number, number][]) {
    const body = context.createOscillator();
    const bodyGain = context.createGain();
    body.type = "sine";
    body.frequency.setValueAtTime(frequency * (0.96 + impact * 0.08), start);
    bodyGain.gain.setValueAtTime(gain * (0.8 + impact * 0.8), start);
    bodyGain.gain.exponentialRampToValueAtTime(
      0.0001,
      start + duration * decay,
    );
    body.connect(bodyGain);
    bodyGain.connect(master);
    body.start(start);
    body.stop(start + duration * decay * 1.2);
  }

  for (const [frequency, gain, decay] of [
    [860, 0.054, 1.1],
    [1420, 0.09, 1.0],
    [2240, 0.12, 0.88],
    [3300, 0.098, 0.74],
    [4650, 0.06, 0.56],
    [6200, 0.024, 0.38],
  ] satisfies [number, number, number][]) {
    const resonance = context.createBiquadFilter();
    resonance.type = "bandpass";
    resonance.frequency.setValueAtTime(
      frequency * (0.99 + impact * 0.025),
      start,
    );
    resonance.Q.setValueAtTime(13 + impact * 7, start);
    const impulse = context.createBufferSource();
    impulse.buffer = ceramicImpulseBuffer(context);
    const impulseGain = context.createGain();
    impulseGain.gain.setValueAtTime(
      settings.ring * gain * (0.9 + impact * 0.7),
      start,
    );
    impulseGain.gain.exponentialRampToValueAtTime(
      0.0001,
      start + duration * decay,
    );
    impulse.connect(resonance);
    resonance.connect(impulseGain);
    impulseGain.connect(master);
    impulse.start(start);
    impulse.stop(start + 0.018);
  }

  for (const [offset, frequency, gain] of [
    [0, 3200, 0.18],
    [0.004, 4700, 0.105],
  ] satisfies [number, number, number][]) {
    const click = context.createOscillator();
    const clickGain = context.createGain();
    click.type = "sine";
    click.frequency.setValueAtTime(frequency + impact * 1200, start + offset);
    clickGain.gain.setValueAtTime(
      settings.chink * gain * (0.95 + impact * 0.7),
      start + offset,
    );
    clickGain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.014);
    click.connect(clickGain);
    clickGain.connect(master);
    click.start(start + offset);
    click.stop(start + offset + 0.018);
  }
}

function acrylicNoiseBuffer(context: AudioContext): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(context.sampleRate * 0.08));
  const buffer = context.createBuffer(1, sampleCount, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < sampleCount; index += 1) {
    const envelope = 1 - index / sampleCount;
    data[index] = (Math.random() * 2 - 1) * envelope * envelope;
  }
  return buffer;
}

function ceramicImpulseBuffer(context: AudioContext): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(context.sampleRate * 0.018));
  const buffer = context.createBuffer(1, sampleCount, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < sampleCount; index += 1) {
    const envelope = Math.exp(-index / (sampleCount * 0.14));
    const brightGrain = index % 2 === 0 ? 1 : -1;
    data[index] = brightGrain * envelope * (0.65 + Math.random() * 0.35);
  }
  return buffer;
}

function discardPickupControlPoint(from: Vec3, to: Vec3, height: number): Vec3 {
  return [
    (from[0] + to[0]) / 2,
    Math.max(height, from[1], to[1]),
    (from[2] + to[2]) / 2,
  ];
}

function tableFlipOriginPlayerFromEvent(
  seed: string,
  event: GameEvent | undefined,
): PlayerId | undefined {
  if (event?.type !== "winDeclared") {
    return undefined;
  }
  return tableFlipOriginPlayer(seed, event.player, event.from);
}

function FlipTable({
  active,
  showSurface,
  settings,
  debugSettings,
  tableFriction,
}: {
  active: boolean;
  showSurface: boolean;
  settings: TableFlipSettings;
  debugSettings: TableFlipDebugSettings;
  tableFriction: number;
}) {
  const bodyRef = useRef<RapierRigidBody>(null);
  const elapsedRef = useRef(0);
  const didReleaseRef = useRef(false);
  const previousPoseRef = useRef<
    | {
        position: THREE.Vector3;
        quaternion: THREE.Quaternion;
      }
    | undefined
  >(undefined);

  const surface = useRef<THREE.Group>(null);
  const camera = useThree((state) => state.camera);
  const rest = useMemo(() => new THREE.Vector3(), []);
  const moved = useRef(false);

  // Restore the previous orbit before CameraPresetSync and OrbitControls
  // update. Apply the temporary framing after Rapier interpolates the slab.
  const restore = useCallback(() => {
    if (moved.current) camera.position.copy(rest);
    moved.current = false;
  }, [camera, rest]);
  useFrame(restore, -3);
  useLayoutEffect(() => restore, [restore]);
  useFrame(() => {
    if (
      !active ||
      !surface.current ||
      !(camera instanceof THREE.PerspectiveCamera)
    )
      return;
    rest.copy(camera.position);
    moved.current = true;
    surface.current.updateWorldMatrix(true, false);
    frameTableFlip(camera, surface.current.matrixWorld, elapsedRef.current);
  });

  // Advance the hinge once per Rapier step. A single render-frame jump
  // would apply 3 steps of motion at once on a 30 Hz screen saver.
  useBeforePhysicsStep(() => {
    if (!bodyRef.current) {
      return;
    }
    if (!active) {
      didReleaseRef.current = false;
      elapsedRef.current = 0;
      previousPoseRef.current = undefined;
      bodyRef.current.setBodyType(rapierRigidBodyType.kinematicPosition, true);
      bodyRef.current.setLinvel({ x: 0, y: 0, z: 0 }, true);
      bodyRef.current.setAngvel({ x: 0, y: 0, z: 0 }, true);
      bodyRef.current.setNextKinematicTranslation({
        x: 0,
        y: -tableSlabDepth / 2,
        z: 0,
      });
      bodyRef.current.setNextKinematicRotation(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0)),
      );
      return;
    }

    if (didReleaseRef.current) {
      return;
    }

    elapsedRef.current = Math.min(
      elapsedRef.current + flipTimeStep,
      debugSettings.flipDurationSeconds + 0.2,
    );
    const rawProgress = Math.min(
      elapsedRef.current / debugSettings.flipDurationSeconds,
      1,
    );
    const progress = easeInOutCubic(rawProgress);
    const lift =
      Math.sin(progress * Math.PI) * 0.18 + progress * debugSettings.tableLift;
    const { position, quaternion } = tableFlipPose(
      progress,
      lift,
      settings,
      debugSettings,
    );
    bodyRef.current.setNextKinematicTranslation({
      x: position.x,
      y: position.y,
      z: position.z,
    });
    bodyRef.current.setNextKinematicRotation(quaternion);

    const previousPose = previousPoseRef.current;
    if (rawProgress >= debugSettings.releaseAt && previousPose) {
      const linearVelocity = position
        .clone()
        .sub(previousPose.position)
        .multiplyScalar(1 / flipTimeStep);
      const deltaQuaternion = quaternion
        .clone()
        .multiply(previousPose.quaternion.clone().invert());
      const axis = new THREE.Vector3();
      const angle =
        2 * Math.acos(THREE.MathUtils.clamp(deltaQuaternion.w, -1, 1));
      const axisScale = Math.sqrt(1 - deltaQuaternion.w * deltaQuaternion.w);
      if (axisScale > 0.0001) {
        axis.set(
          deltaQuaternion.x / axisScale,
          deltaQuaternion.y / axisScale,
          deltaQuaternion.z / axisScale,
        );
      } else {
        axis.set(0, 0, 0);
      }
      const angularVelocity = axis.multiplyScalar(angle / flipTimeStep);
      bodyRef.current.setTranslation(position, true);
      bodyRef.current.setRotation(quaternion, true);
      bodyRef.current.setBodyType(rapierRigidBodyType.dynamic, true);
      bodyRef.current.setLinvel(linearVelocity, true);
      bodyRef.current.setAngvel(angularVelocity, true);
      didReleaseRef.current = true;
      return;
    }

    previousPoseRef.current = {
      position,
      quaternion,
    };
  });

  return (
    <RigidBody
      ref={bodyRef}
      type="kinematicPosition"
      colliders={false}
      position={[0, -tableSlabDepth / 2, 0]}
      rotation={[0, 0, 0]}
      friction={tableFriction}
      restitution={0.02}
    >
      <CuboidCollider
        args={[tableHalfSize, tableSlabDepth / 2, tableHalfSize]}
        friction={tableFriction}
        restitution={0.02}
      />
      {/* Keep tiles on the moving rim until they clear its top. */}
      {[0, 1, 2, 3].map((side) => {
        const alongX = side % 2 === 0;
        const centre = (side < 2 ? 1 : -1) * (tableHalfSize + railWidth / 2);
        const length = alongX ? tableHalfSize + railWidth : tableHalfSize;
        return (
          <CuboidCollider
            key={side}
            position={[
              alongX ? 0 : centre,
              railHeight / 2,
              alongX ? centre : 0,
            ]}
            args={[
              alongX ? length : railWidth / 2,
              (tableSlabDepth + railHeight) / 2,
              alongX ? railWidth / 2 : length,
            ]}
            friction={tableFriction}
            restitution={0.02}
          />
        );
      })}
      {showSurface ? (
        <group ref={surface} position={[0, tableSlabDepth / 2, 0]}>
          <TableSurface />
        </group>
      ) : null}
    </RigidBody>
  );
}

function tableFlipPose(
  progress: number,
  lift: number,
  settings: TableFlipSettings,
  debugSettings: TableFlipDebugSettings,
): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
  if (settings.originPlayer === undefined) {
    const slide = settings.flipDirection * progress * debugSettings.tableSlide;
    const pitch = -settings.flipDirection * progress * debugSettings.flipRange;
    const roll =
      settings.flipDirection * progress * debugSettings.flipRange * 0.24;
    const yaw = settings.yaw * progress;
    return {
      position: new THREE.Vector3(
        slide,
        -tableSlabDepth / 2 + lift,
        -progress * 0.22,
      ),
      quaternion: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(pitch, yaw, roll),
      ),
    };
  }

  const forward = new THREE.Vector3(...playerForward(settings.originPlayer));
  const right = new THREE.Vector3(...playerRight(settings.originPlayer));
  const primaryRotation = new THREE.Quaternion().setFromAxisAngle(
    right,
    -progress * debugSettings.flipRange,
  );
  const secondaryRotation = new THREE.Quaternion().setFromAxisAngle(
    forward,
    settings.flipDirection * progress * debugSettings.flipRange * 0.2,
  );
  const yawRotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    settings.yaw * progress,
  );
  const quaternion = yawRotation
    .multiply(secondaryRotation)
    .multiply(primaryRotation);
  const oppositeEdgePivot = forward
    .clone()
    .multiplyScalar(-tableHalfSize * 0.82);
  const rotatedPivot = oppositeEdgePivot.clone().applyQuaternion(quaternion);
  const hingeCompensation = oppositeEdgePivot.clone().sub(rotatedPivot);
  const slide = forward
    .clone()
    .multiplyScalar(-progress * debugSettings.tableSlide);
  const position = new THREE.Vector3(0, -tableSlabDepth / 2 + lift, 0)
    .add(hingeCompensation)
    .add(slide);
  return { position, quaternion };
}

function TableFlipPhysicsTile({
  tilePhysics,
  settings,
  onContactSound,
  visible,
}: {
  tilePhysics: TableFlipTilePhysics;
  settings: TableFlipDebugSettings;
  onContactSound: (payload: ContactForcePayload) => void;
  visible: boolean;
}) {
  const bodyRef = useRef<RapierRigidBody>(null);
  const elapsedRef = useRef(0);

  // Scatter once as the edge accelerates. Retain the velocity imparted by
  // the moving table, including the different speeds at each end of the hinge.
  useBeforePhysicsStep(() => {
    const body = bodyRef.current;
    const scatterAt = settings.flipDurationSeconds * 0.28;
    if (!body || elapsedRef.current >= scatterAt) return;
    elapsedRef.current += flipTimeStep;
    if (elapsedRef.current < scatterAt) return;
    const velocity = body.linvel();
    body.setLinvel(
      {
        x: velocity.x + tilePhysics.linearVelocity[0] * settings.tileImpulse,
        y: velocity.y + tilePhysics.linearVelocity[1] * settings.tileLift,
        z: velocity.z + tilePhysics.linearVelocity[2] * settings.tileImpulse,
      },
      true,
    );
    const spin = body.angvel();
    body.setAngvel(
      {
        x: spin.x + tilePhysics.angularVelocity[0] * settings.tileSpin,
        y: spin.y + tilePhysics.angularVelocity[1] * settings.tileSpin,
        z: spin.z + tilePhysics.angularVelocity[2] * settings.tileSpin,
      },
      true,
    );
  });

  return (
    <RigidBody
      ref={bodyRef}
      type="dynamic"
      userData={{ kind: "discardTile", tileId: tilePhysics.placement.tile.id }}
      colliders={false}
      position={[
        tilePhysics.placement.position[0],
        tilePhysics.placement.position[1],
        tilePhysics.placement.position[2],
      ]}
      rotation={[
        tilePhysics.placement.rotation[0],
        tilePhysics.placement.rotation[1],
        tilePhysics.placement.rotation[2],
      ]}
      restitution={0.02}
      friction={1.2}
      linearDamping={settings.tileDamping}
      angularDamping={settings.tileDamping}
      ccd
      softCcdPrediction={0.12}
      additionalSolverIterations={8}
      canSleep
      onContactForce={onContactSound}
    >
      <CuboidCollider
        args={[tileSize.width / 2, tileSize.height / 2, tileSize.depth / 2]}
      />
      <group visible={visible}>
        <TileBlock
          tile={tilePhysics.placement.tile}
          faceUp={tilePhysics.placement.faceUp}
        />
      </group>
    </RigidBody>
  );
}

function DiscardPhysicsTile({
  placement,
  flick,
  handoffKey,
  settings,
  onContactSound,
  onFlickStarted,
  onPoseChange,
  visible,
}: {
  placement: TilePlacement;
  flick?: {
    position: Vec3;
    rotation: Vec3;
    linearVelocity: Vec3;
    angularVelocity: Vec3;
    delayMs: number;
  };
  handoffKey?: string;
  settings: FlickDebugSettings;
  onContactSound: (payload: ContactForcePayload) => void;
  onFlickStarted: (handoffKey: string) => void;
  onPoseChange: (tileId: string, pose: TilePose) => void;
  visible: boolean;
}) {
  const [isActive, setIsActive] = useState(!flick);
  const [bodyType, setBodyType] = useState<RigidBodyProps["type"]>(
    flick ? "dynamic" : "kinematicPosition",
  );
  const didApplyFlickRef = useRef(false);
  const pendingFlickRef = useRef(flick);
  const flightTime = useRef(0);
  const pendingHandoffKeyRef = useRef(handoffKey);
  const latestPlacementRef = useRef(placement);
  const initialPlacementRef = useRef(placement);
  const bodyRef = useRef<RapierRigidBody>(null);
  const meshGroupRef = useRef<THREE.Group>(null);
  latestPlacementRef.current = placement;

  useEffect(() => {
    if (flick) {
      pendingFlickRef.current = flick;
      pendingHandoffKeyRef.current = handoffKey;
      initialPlacementRef.current = latestPlacementRef.current;
      setBodyType("dynamic");
      setIsActive(false);
      if (meshGroupRef.current) {
        meshGroupRef.current.visible = false;
      }
      didApplyFlickRef.current = false;
      flightTime.current = 0;
      return;
    }

    if (pendingFlickRef.current && !didApplyFlickRef.current) {
      setIsActive(true);
      return;
    }

    pendingFlickRef.current = undefined;
    pendingHandoffKeyRef.current = undefined;
    if (!didApplyFlickRef.current) {
      initialPlacementRef.current = latestPlacementRef.current;
    }
    setBodyType("kinematicPosition");
    setIsActive(true);
    if (meshGroupRef.current) {
      meshGroupRef.current.visible = true;
    }
    const timeout = window.setTimeout(
      () => setBodyType("dynamic"),
      loadedDiscardSettlingMs,
    );
    return () => window.clearTimeout(timeout);
  }, [flick, handoffKey]);

  useFrame((_, delta) => {
    // Use the same frame clock for the approach and the physics handoff.
    if (!isActive && flick) {
      flightTime.current += delta;
      if (flightTime.current >= flick.delayMs / 1000) setIsActive(true);
      return;
    }
    if (bodyRef.current && isActive) {
      const position = bodyRef.current.translation();
      const rotation = bodyRef.current.rotation();
      const euler = new THREE.Euler().setFromQuaternion(
        new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w),
      );
      onPoseChange(placement.tile.id, {
        position: [position.x, position.y, position.z],
        rotation: [euler.x, euler.y, euler.z],
      });
    }

    const activeFlick = flick ?? pendingFlickRef.current;
    if (
      !activeFlick ||
      !isActive ||
      !bodyRef.current ||
      didApplyFlickRef.current
    ) {
      return;
    }
    didApplyFlickRef.current = true;
    pendingFlickRef.current = undefined;
    bodyRef.current.setAngvel(
      {
        x: activeFlick.angularVelocity[0] * settings.spin,
        y: activeFlick.angularVelocity[1] * settings.spin,
        z: activeFlick.angularVelocity[2] * settings.spin,
      },
      true,
    );
    bodyRef.current.setLinvel(
      {
        x: activeFlick.linearVelocity[0] * settings.force,
        y: activeFlick.linearVelocity[1] * settings.lift,
        z: activeFlick.linearVelocity[2] * settings.force,
      },
      true,
    );
    if (meshGroupRef.current) {
      meshGroupRef.current.visible = true;
    }
    if (pendingHandoffKeyRef.current) {
      onFlickStarted(pendingHandoffKeyRef.current);
      pendingHandoffKeyRef.current = undefined;
    }
  });

  if (!isActive) {
    return null;
  }

  return (
    <RigidBody
      ref={bodyRef}
      type={bodyType}
      userData={{ kind: "discardTile", tileId: placement.tile.id }}
      colliders={false}
      position={initialPlacementRef.current.position}
      rotation={initialPlacementRef.current.rotation}
      restitution={0.02}
      friction={settings.tileFriction}
      linearDamping={settings.linearDamping}
      angularDamping={settings.angularDamping}
      enabledRotations={[false, true, false]}
      onContactForce={onContactSound}
      canSleep
    >
      <CuboidCollider
        args={[tileSize.width / 2, tileSize.height / 2, tileSize.depth / 2]}
      />
      <group ref={meshGroupRef} visible={visible && !flick}>
        <TileBlock tile={initialPlacementRef.current.tile} faceUp />
      </group>
    </RigidBody>
  );
}

function AnimatedTile({
  tile,
  from,
  to,
  fromRotation,
  toRotation,
  via,
  drawStaging,
  flipAxis,
  faceUp = true,
  motion = "arc",
  timing,
  handoffKey,
  registerHandoff,
  onPoseChange,
}: {
  tile: TileInstance;
  from: Vec3;
  to: Vec3;
  fromRotation: Vec3;
  toRotation: Vec3;
  via?: {
    position: Vec3;
    rotation: Vec3;
    holdMs?: number;
  };
  drawStaging?: {
    position: Vec3;
  };
  flipAxis?: Vec3;
  faceUp?: boolean;
  motion?: TileAnimation["motion"];
  timing?: TileAnimation["timing"];
  handoffKey?: string;
  registerHandoff?: (
    handoffKey: string,
    hideAnimatedTile: (() => void) | undefined,
  ) => void;
  onPoseChange?: (tileId: string, pose: TilePose | undefined) => void;
}) {
  const ref = useRef<THREE.Group>(null);
  const elapsedRef = useRef(0);
  const [isDrawFaceHidden, setIsDrawFaceHidden] = useState(
    motion === "drawConcealed",
  );
  const [isFlipFaceUp, setIsFlipFaceUp] = useState(motion !== "flipReveal");

  useLayoutEffect(() => {
    if (!handoffKey || !registerHandoff) {
      return;
    }
    const hideAnimatedTile = () => {
      if (ref.current) {
        ref.current.visible = false;
      }
    };
    registerHandoff(handoffKey, hideAnimatedTile);
    return () => registerHandoff(handoffKey, undefined);
  }, [handoffKey, registerHandoff]);

  useLayoutEffect(() => {
    if (motion !== "drawConcealed") {
      return;
    }
    applyDrawTransform(
      ref.current,
      from,
      from,
      drawFaceDownWallRotation(fromRotation),
      drawFaceDownWallRotation(fromRotation),
      0,
      0,
    );
  }, [from, fromRotation, motion]);

  const { delay = 0, tempo = 1, lift = 0 } = timing ?? {};
  const finished = useRef(false);
  const shiftDuration = 0.22 * tempo;
  useFrame((_, delta) => {
    if (finished.current) return;
    if (motion === "adjust") {
      elapsedRef.current += delta;
      const t = smoothstep(
        clamp01((elapsedRef.current - delay) / shiftDuration),
      );
      const pulse = timing?.consider
        ? Math.sin(
            Math.PI * clamp01(elapsedRef.current / considerationSeconds),
          ) ** 2
        : 0;
      applyAnimatedTransform(
        ref.current,
        from,
        to,
        fromRotation,
        toRotation,
        t,
        pulse * 0.09,
      );
      return;
    }
    const holdSeconds = (via?.holdMs ?? 0) / 1000;
    const firstDuration =
      motion === "discardToss"
        ? discardFlightSeconds * tempo
        : motion === "claimToss"
          ? 0.58 * tempo
          : via
            ? 0.42
            : motion === "drawConcealed"
              ? 0.46 * tempo
              : motion === "knockdown"
                ? 0.72
                : 0.64;
    const secondDuration =
      motion === "discardToss" || motion === "claimToss"
        ? 0
        : via
          ? 0.5
          : motion === "drawConcealed"
            ? 0.38
            : 0;
    const drawBlendDuration = motion === "drawConcealed" ? 0.14 : 0;
    const totalDuration =
      firstDuration + holdSeconds + secondDuration - drawBlendDuration;
    const fullDuration = totalDuration + delay;
    elapsedRef.current = Math.min(elapsedRef.current + delta, fullDuration);
    const elapsed = Math.max(0, elapsedRef.current - delay);
    if (
      motion === "drawConcealed" &&
      isDrawFaceHidden &&
      elapsed >= firstDuration - drawBlendDuration
    ) {
      setIsDrawFaceHidden(false);
    }
    if (motion === "flipReveal" && !isFlipFaceUp && elapsed >= 0.32) {
      setIsFlipFaceUp(true);
    }
    if (motion === "drawConcealed") {
      const staging = drawStaging?.position ?? to;
      const settleStart = firstDuration - drawBlendDuration;
      if (elapsed <= settleStart) {
        const t = easeOutCubic(elapsed / firstDuration);
        const arc = Math.sin(t * Math.PI) * (0.24 + lift);
        applyDrawTransform(
          ref.current,
          from,
          staging,
          drawFaceDownWallRotation(fromRotation),
          drawFaceDownWallRotation(fromRotation),
          t,
          arc,
        );
        return;
      }

      if (elapsed <= settleStart + secondDuration) {
        const t = clamp01((elapsed - settleStart) / secondDuration);
        const rotationProgress = clamp01(t / 0.7);
        const startRotation = drawFaceDownWallRotation(fromRotation);
        const finalRotation = eulerToQuaternion(toRotation);
        const rotation = slerpQuaternions(
          startRotation,
          finalRotation,
          rotationProgress,
        );
        if (elapsed < firstDuration) {
          const approachT = easeOutCubic(elapsed / firstDuration);
          const approachArc = Math.sin(approachT * Math.PI) * (0.24 + lift);
          const approachPosition = drawPosition(
            from,
            staging,
            approachT,
            approachArc,
          );
          const settlePosition = drawPosition(staging, to, t, 0);
          const blend = smoothstep(
            clamp01((elapsed - settleStart) / drawBlendDuration),
          );
          const position = lerpVec3(approachPosition, settlePosition, blend);
          applyDrawTransform(
            ref.current,
            position,
            position,
            rotation,
            rotation,
            1,
            0,
          );
          return;
        }
        applyDrawTransform(ref.current, staging, to, rotation, rotation, t, 0);
        return;
      }

      applyDrawTransform(
        ref.current,
        to,
        to,
        eulerToQuaternion(toRotation),
        eulerToQuaternion(toRotation),
        1,
        0,
      );
      return;
    }

    if (motion === "flipReveal") {
      const duration = 0.64;
      const t = easeInOutCubic(elapsed / duration);
      const firstHalf = Math.min(t / 0.5, 1);
      const secondHalf = Math.max((t - 0.5) / 0.5, 0);
      const axis = new THREE.Vector3(
        ...(flipAxis ?? ([1, 0, 0] satisfies Vec3)),
      ).normalize();
      const baseRotation = eulerToQuaternion(toRotation);
      const edgeRotation = new THREE.Quaternion()
        .setFromAxisAngle(axis, Math.PI / 2)
        .multiply(baseRotation);
      const rotation =
        t < 0.5
          ? slerpQuaternions(
              eulerToQuaternion(fromRotation),
              edgeRotation,
              firstHalf,
            )
          : slerpQuaternions(edgeRotation, baseRotation, secondHalf);
      applyDrawTransform(ref.current, from, to, rotation, rotation, 1, 0);
      return;
    }

    if ((motion === "discardToss" || motion === "claimToss") && via) {
      const progress = clamp01(elapsed / firstDuration);
      const t =
        motion === "discardToss"
          ? easeOutCubic(progress)
          : easeInOutCubic(progress);
      applyBezierAnimatedTransform(
        ref.current,
        from,
        [via.position[0], via.position[1] + 2 * lift, via.position[2]],
        to,
        fromRotation,
        toRotation,
        t,
      );
      return;
    }

    if (!via) {
      const progress = clamp01(elapsed / firstDuration);
      const t =
        motion === "knockdown"
          ? easeInOutCubic(progress)
          : easeOutCubic(progress);
      const arc =
        motion === "knockdown"
          ? Math.sin(t * Math.PI) * 0.035
          : Math.sin(t * Math.PI) * 0.32;
      applyAnimatedTransform(
        ref.current,
        from,
        to,
        fromRotation,
        toRotation,
        t,
        arc,
        motion,
      );
      return;
    }

    if (elapsed <= firstDuration) {
      const progress = elapsed / firstDuration;
      const t = easeOutCubic(progress);
      const arc = Math.sin(t * Math.PI) * 0.08;
      applyAnimatedTransform(
        ref.current,
        from,
        via.position,
        fromRotation,
        via.rotation,
        t,
        arc,
      );
      return;
    }

    if (elapsed <= firstDuration + holdSeconds) {
      applyAnimatedTransform(
        ref.current,
        via.position,
        via.position,
        via.rotation,
        via.rotation,
        1,
        0,
      );
      return;
    }

    const progress = (elapsed - firstDuration - holdSeconds) / secondDuration;
    const t = easeInOutCubic(progress);
    applyAnimatedTransform(
      ref.current,
      via.position,
      to,
      via.rotation,
      toRotation,
      t,
      0,
    );
  });

  useFrame(() => {
    if (finished.current) return;
    if (motion === "adjust" && elapsedRef.current >= delay + shiftDuration)
      finished.current = true;
    const pose = groupTilePose(ref.current);
    if (pose) {
      onPoseChange?.(tile.id, pose);
    }
  });

  useEffect(
    () => () => {
      onPoseChange?.(tile.id, undefined);
    },
    [onPoseChange, tile.id],
  );

  return (
    <group ref={ref} position={from} rotation={fromRotation}>
      {motion === "drawConcealed" ? (
        <TileBlock faceUp tile={tile} faceVisible={!isDrawFaceHidden} />
      ) : motion === "flipReveal" ? (
        <TileBlock tile={tile} faceUp={isFlipFaceUp} />
      ) : (
        <TileBlock tile={tile} faceUp={faceUp} />
      )}
    </group>
  );
}

function TileMesh({
  placement,
  onPoseChange,
}: {
  placement: TilePlacement;
  onPoseChange?: (tileId: string, pose: TilePose | undefined) => void;
}) {
  const ref = useRef<THREE.Group>(null);

  useLayoutEffect(() => {
    onPoseChange?.(placement.tile.id, groupTilePose(ref.current));
    return () => onPoseChange?.(placement.tile.id, undefined);
  }, [onPoseChange, placement]);

  return (
    <group
      ref={ref}
      position={placement.position}
      rotation={placement.rotation}
    >
      <TileBlock tile={placement.tile} faceUp={placement.faceUp} />
    </group>
  );
}

function groupTilePose(group: THREE.Group | null): TilePose | undefined {
  if (!group) {
    return undefined;
  }
  const rotation = new THREE.Euler().setFromQuaternion(group.quaternion);
  return {
    position: [group.position.x, group.position.y, group.position.z],
    rotation: [rotation.x, rotation.y, rotation.z],
  };
}

function drawFaceDownWallRotation(rotation: Vec3): THREE.Quaternion {
  return eulerToQuaternion(rotation).multiply(
    new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI,
    ),
  );
}

function eulerToQuaternion(rotation: Vec3): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rotation[0], rotation[1], rotation[2]),
  );
}

function slerpQuaternions(
  from: THREE.Quaternion,
  to: THREE.Quaternion,
  progress: number,
): THREE.Quaternion {
  return from.clone().slerp(to, progress);
}

function applyDrawTransform(
  group: THREE.Group | null,
  from: Vec3,
  to: Vec3,
  fromRotation: THREE.Quaternion,
  toRotation: THREE.Quaternion,
  progress: number,
  arc: number,
) {
  if (!group) {
    return;
  }
  group.position.set(
    THREE.MathUtils.lerp(from[0], to[0], progress),
    THREE.MathUtils.lerp(from[1], to[1], progress) + arc,
    THREE.MathUtils.lerp(from[2], to[2], progress),
  );
  group.quaternion.copy(fromRotation).slerp(toRotation, progress);
}

function drawPosition(
  from: Vec3,
  to: Vec3,
  progress: number,
  arc: number,
): Vec3 {
  return [
    THREE.MathUtils.lerp(from[0], to[0], progress),
    THREE.MathUtils.lerp(from[1], to[1], progress) + arc,
    THREE.MathUtils.lerp(from[2], to[2], progress),
  ];
}

function lerpVec3(from: Vec3, to: Vec3, progress: number): Vec3 {
  return [
    THREE.MathUtils.lerp(from[0], to[0], progress),
    THREE.MathUtils.lerp(from[1], to[1], progress),
    THREE.MathUtils.lerp(from[2], to[2], progress),
  ];
}

function applyBezierAnimatedTransform(
  group: THREE.Group | null,
  from: Vec3,
  control: Vec3,
  to: Vec3,
  fromRotation: Vec3,
  toRotation: Vec3,
  progress: number,
) {
  if (!group) {
    return;
  }
  const position = bezierPoint(from, control, to, progress);
  group.position.set(position[0], position[1], position[2]);
  group.quaternion
    .copy(eulerToQuaternion(fromRotation))
    .slerp(eulerToQuaternion(toRotation), progress);
}

function bezierPoint(
  from: Vec3,
  control: Vec3,
  to: Vec3,
  progress: number,
): Vec3 {
  const inverse = 1 - progress;
  return [
    inverse * inverse * from[0] +
      2 * inverse * progress * control[0] +
      progress * progress * to[0],
    inverse * inverse * from[1] +
      2 * inverse * progress * control[1] +
      progress * progress * to[1],
    inverse * inverse * from[2] +
      2 * inverse * progress * control[2] +
      progress * progress * to[2],
  ];
}

function applyAnimatedTransform(
  group: THREE.Group | null,
  from: Vec3,
  to: Vec3,
  fromRotation: Vec3,
  toRotation: Vec3,
  progress: number,
  arc: number,
  motion:
    | "arc"
    | "drawConcealed"
    | "discardToss"
    | "claimToss"
    | "knockdown"
    | "flipReveal" = "arc",
) {
  if (!group) {
    return;
  }
  group.position.set(
    THREE.MathUtils.lerp(from[0], to[0], progress),
    THREE.MathUtils.lerp(from[1], to[1], progress) + arc,
    THREE.MathUtils.lerp(from[2], to[2], progress),
  );
  if (motion === "knockdown") {
    const fromQuaternion = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(fromRotation[0], fromRotation[1], fromRotation[2]),
    );
    const toQuaternion = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(toRotation[0], toRotation[1], toRotation[2]),
    );
    group.quaternion.copy(fromQuaternion).slerp(toQuaternion, progress);
    return;
  }
  group.rotation.set(
    THREE.MathUtils.lerp(fromRotation[0], toRotation[0], progress),
    THREE.MathUtils.lerp(fromRotation[1], toRotation[1], progress),
    THREE.MathUtils.lerp(fromRotation[2], toRotation[2], progress),
  );
}

function useTileTexturesReady(urls: string[]): boolean {
  const [isReady, setIsReady] = useState(() => areTileTexturesReady(urls));

  useEffect(() => {
    if (urls.length === 0) {
      setIsReady(true);
      return;
    }

    let isMounted = true;
    const updateReady = () => {
      if (isMounted) {
        setIsReady(areTileTexturesReady(urls));
      }
    };
    const subscriptions: Array<{
      entry: TileTextureEntry;
      listener: (texture: THREE.Texture | undefined) => void;
    }> = [];

    for (const url of urls) {
      const entry = ensureTileTextureLoading(url);
      if (!entry.texture && !entry.didFail) {
        entry.listeners.add(updateReady);
        subscriptions.push({ entry, listener: updateReady });
      }
    }

    updateReady();
    return () => {
      isMounted = false;
      for (const { entry, listener } of subscriptions) {
        entry.listeners.delete(listener);
      }
    };
  }, [urls]);

  return isReady;
}

function areTileTexturesReady(urls: string[]): boolean {
  return urls.every((url) => {
    const entry = tileTextureCache.get(url);
    return Boolean(entry?.texture || entry?.didFail);
  });
}

function ensureTileTextureLoading(url: string): TileTextureEntry {
  let entry = tileTextureCache.get(url);
  if (!entry) {
    entry = { isLoading: false, listeners: new Set() };
    tileTextureCache.set(url, entry);
  }

  if (entry.texture || entry.didFail || entry.isLoading) {
    return entry;
  }

  entry.isLoading = true;
  let didSettle = false;
  const timeout = window.setTimeout(() => {
    if (didSettle) {
      return;
    }
    didSettle = true;
    const timedOutEntry = tileTextureCache.get(url);
    if (!timedOutEntry) {
      return;
    }
    timedOutEntry.isLoading = false;
    timedOutEntry.didFail = true;
    for (const listener of timedOutEntry.listeners) {
      listener(undefined);
    }
  }, tileTextureLoadTimeoutMs);
  new THREE.TextureLoader().load(
    url,
    (loadedTexture) => {
      if (didSettle) {
        loadedTexture.dispose();
        return;
      }
      didSettle = true;
      window.clearTimeout(timeout);
      configureTileTexture(loadedTexture);
      const loadedEntry = tileTextureCache.get(url);
      if (!loadedEntry) {
        return;
      }
      loadedEntry.texture = loadedTexture;
      loadedEntry.isLoading = false;
      for (const listener of loadedEntry.listeners) {
        listener(loadedTexture);
      }
    },
    undefined,
    () => {
      if (didSettle) {
        return;
      }
      didSettle = true;
      window.clearTimeout(timeout);
      const failedEntry = tileTextureCache.get(url);
      if (!failedEntry) {
        return;
      }
      failedEntry.isLoading = false;
      failedEntry.didFail = true;
      for (const listener of failedEntry.listeners) {
        listener(undefined);
      }
    },
  );

  return entry;
}

function configureTileTexture(texture: THREE.Texture): void {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
}

function easeOutCubic(value: number): number {
  return 1 - (1 - value) ** 3;
}

function easeInOutCubic(value: number): number {
  return value < 0.5
    ? 4 * value * value * value
    : 1 - (-2 * value + 2) ** 3 / 2;
}

function smoothstep(value: number): number {
  return value * value * (3 - 2 * value);
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}
