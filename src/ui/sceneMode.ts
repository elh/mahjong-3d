// Both builds default to the furnished room. The physics version is a
// build-time opt-in only, with a plain green surround and no room geometry.
export const sceneMode =
  import.meta.env.VITE_SCENE_MODE === "table-flip" ? "table-flip" : "teahouse";
