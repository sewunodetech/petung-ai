const preference = "petung.stt-audio-dataset.enabled.v1";

export function audioDatasetEnabled() {
  try { return localStorage.getItem(preference) === "1"; } catch { return false; }
}

export function enableAudioDataset(enabled: boolean) {
  localStorage.setItem(preference, enabled ? "1" : "0");
}
