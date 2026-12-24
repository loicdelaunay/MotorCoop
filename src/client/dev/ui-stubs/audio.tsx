/** Remplaçant muet du module audio, pour travailler les écrans seuls. */
const no = () => undefined;
export const audio = { unlock: async () => undefined, setVolumes: no, music: no, startLevel: no, frame: no, onEvents: no, stopLevel: no, ui: no, suspend: no, resume: no };
