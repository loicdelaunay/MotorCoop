/**
 * Métronome de secours : dans un onglet caché, requestAnimationFrame s'arrête et les minuteries de la
 * page tombent à une par seconde, mais pas celles d'un worker. En réseau, l'autre joueur continue.
 */
setInterval(() => postMessage(0), 1000 / 60);
