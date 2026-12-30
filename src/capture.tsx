// bun run dev → /capture.html?seed=taipei-77&turn=30&yaw=-19&elevation=29&distance=7.1&width=2400&height=1260
// This separate Vite entry isn't bundled with the viewer or screen saver.
import { createRoot } from "react-dom/client";
import { stageStill } from "./stageStill";
import { screenSaverFrameEventName } from "./ui/screenSaverSurface";
import { ThreeGameView } from "./ui/three/ThreeGameView";

const params = new URLSearchParams(location.search);
const value = (key: string, fallback: number) =>
  Number(params.get(key) ?? fallback);
const save = document.querySelector<HTMLAnchorElement>("#save")!;
const frame = document.querySelector<HTMLElement>("#frame")!;

function capture() {
  const width = value("width", 2400),
    height = value("height", 1260);
  const seed = params.get("seed") || "taipei-77";
  const turn = value("turn", 30);
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 8192) ||
    width * height > 16777216
  )
    throw new Error(
      "Choose a positive size up to 16 megapixels and 8192 pixels per side.",
    );
  const { replay, eventIndex, tiles } = stageStill(seed, turn);
  const yaw = (value("yaw", -19) * Math.PI) / 180;
  const elevation = (value("elevation", 29) * Math.PI) / 180;
  const distance = value("distance", 7.1);
  const radius = distance * Math.cos(elevation);
  const targetY = value("targetY", -0.52);
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  const root = createRoot(frame);
  root.render(
    <ThreeGameView
      replay={replay}
      currentEvent={replay.currentEvent}
      previousReplay={undefined}
      nextEvent={undefined}
      eventIndex={eventIndex}
      roundKey={seed}
      still={{
        tiles,
        camera: {
          position: [
            radius * Math.sin(yaw),
            targetY + distance * Math.sin(elevation),
            radius * Math.cos(yaw),
          ],
          target: [0, targetY, 0],
          fov: value("fov", 41.5),
          minDistance: 1,
          maxDistance: 30,
          minPolarAngle: 0,
          maxPolarAngle: Math.PI / 2,
        },
      }}
      sceneReadyMode="timer"
      screenSaverFrameDriver
      renderDpr={1}
      audioEnabled={false}
      pointerControlsEnabled={false}
      cameraAutoRotate={false}
      onSceneReady={renderStill}
    />,
  );
  // Advance the existing native frame driver, reading WebGL synchronously
  // before the browser clears the drawing buffer. Stop rendering after export.
  function renderStill() {
    for (let frameIndex = 0; frameIndex < 3; frameIndex++) {
      const timestampMs = 1000 + (frameIndex * 1000) / 30;
      window.dispatchEvent(
        new CustomEvent(screenSaverFrameEventName, { detail: { timestampMs } }),
      );
    }
    const canvas = frame.querySelector("canvas")!;
    save.href = canvas.toDataURL("image/png");
    const preview = new Image();
    preview.src = save.href;
    preview.alt = `Mahjong game ${seed} on turn ${turn}`;
    document.body.append(preview);
    queueMicrotask(() => root.unmount());
    save.download = `mahjong-${seed}-${turn}.png`;
    save.textContent = `Save PNG · ${seed} · turn ${turn} · ${canvas.width} × ${canvas.height}`;
  }
}
try {
  capture();
} catch (error) {
  save.textContent = String(error);
}
