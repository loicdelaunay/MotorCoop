/**
 * Catalogue des images à générer avec Nano Banana 3.
 * name → fichier public/assets/<dossier>/<nom>.webp ; alpha = fond transparent.
 */
const WORLD = {
  docks: 'a container port at dusk: petrol-blue sky with a last band of amber light over the sea, sodium lamps glowing orange, sea haze',
  foundry: 'the inside of a gigantic steel foundry at night: near-black brown shadows, molten orange light rising from below, teal rim light from high windows, floating dust and embers',
  skyline: 'an unfinished skyscraper construction site hundreds of metres above a city at night in a storm: violet-grey clouds, cold blue light, red aviation lights, tiny warm city lights far below',
};
const STYLE =
  'High-end 2.5D video game art, semi-realistic painterly rendering with believable worn materials, strict side-on orthographic view with no perspective vanishing point, dramatic industrial lighting, no people, no text, no letters, no logo, no watermark.';
const HAZE = 'Low contrast, strong atmospheric haze, darker and softer than a foreground would be, so that gameplay in front stays readable.';

const list = [];
const add = (dir, name, ratio, alpha, prompt, extra = {}) => list.push({ dir, name, ratio, alpha, prompt, ...extra });

// ── Décors de fond : ciel opaque + 3 couches transparentes, posées par répétition en miroir ──
const layers = {
  docks: {
    sky: 'Matte painting of an empty sky at dusk above a flat calm open sea, horizon line in the lowest tenth of the image. Petrol-blue sky at the top with a few first stars, long layered clouds, one soft band of amber light just above the horizon. Absolutely nothing else in the picture: no land, no building, no ship, no crane, no bird. Semi-realistic painterly video game art, no text.',
    far: 'A long continuous row of far-away harbour gantry cranes and the hull of a moored container ship, as hazy blue silhouettes with a few tiny warm lights, all standing on one common flat base line at the bottom edge.',
    mid: 'A long continuous row of stacked shipping containers in faded paints, a brick warehouse with saw-tooth roof and lit windows, lamp posts, all standing on one common flat base line at the bottom edge.',
    near: 'A long continuous row of quayside details: chain-link fence, bollards, coiled ropes, pallets, a parked forklift, pipes, all standing on one common flat base line at the bottom edge, in dark silhouette with warm rim light.',
  },
  foundry: {
    sky: 'The far interior wall of the immense foundry hall: tall arched windows with faint teal moonlight, smoke haze, a soft orange glow rising from the bottom edge.',
    far: 'A long continuous row of far-away blast furnaces, conveyor bridges and chimneys as hazy brown silhouettes with small glowing openings, all standing on one common flat base line at the bottom edge.',
    mid: 'A long continuous row of heavy foundry machinery: rolling mills, a hanging ladle glowing with molten steel, riveted tanks, thick pipes, catwalks, all standing on one common flat base line at the bottom edge.',
    near: 'A long continuous row of close foundry details: valve wheels, chains hanging, slag heaps, steel coils, railings, all standing on one common flat base line at the bottom edge, in dark silhouette with orange rim light.',
  },
  skyline: {
    sky: 'Matte painting of an empty stormy night sky filling the whole picture: heavy violet-grey clouds lit from inside by one distant lightning glow, slanted rain veils, darker toward the top. Absolutely nothing else in the picture: no horizon, no building, no crane, no tower, no city. Semi-realistic painterly video game art, no text.',
    far: 'A long continuous city skyline of far-away skyscrapers seen from very high up, hazy blue silhouettes with hundreds of tiny warm windows and red aviation lights, on one common flat base line at the bottom edge.',
    mid: 'A long continuous row of unfinished skyscraper frames: concrete columns, steel beams, tower cranes with red lights, safety nets, on one common flat base line at the bottom edge.',
    near: 'A long continuous row of construction site details: scaffolding, rebar bundles, concrete buckets, tarpaulins blown by the wind, railings, on one common flat base line at the bottom edge, in dark silhouette with cold rim light.',
  },
};
for (const w of Object.keys(layers)) {
  const l = layers[w];
  // les ciels extérieurs ne nomment pas le lieu, sinon le modèle y ajoute des grues déjà présentes dans les calques
  add('bg', `${w}-sky`, '16:9', false, w === 'foundry' ? `Backdrop painting set in ${WORLD[w]}. ${l.sky} ${STYLE}` : l.sky);
  for (const k of ['far', 'mid', 'near'])
    add('bg', `${w}-${k}`, '4:1', true, `Parallax layer for a side-scrolling game set in ${WORLD[w]}. ${l[k]} The row runs edge to edge across the full width. Everything above the objects is empty and transparent. ${k === 'near' ? '' : HAZE} ${STYLE}`);
}

// ── Textures de terrain, rendues raccordables ensuite par le script ──
const tex = {
  concrete: 'weathered poured concrete wall with formwork lines, bolt holes, hairline cracks and rust streaks',
  asphalt: 'old dark asphalt with patches, small cracks and oil stains',
  brick: 'old industrial dark red brick wall with sooty mortar',
  dirt: 'compacted brown earth with embedded gravel and small stones, cut in cross-section',
  slag: 'cooled black volcanic-looking foundry slag with faint glowing orange cracks',
  steel: 'riveted dark steel plates with scratches, welds and light rust',
  grate: 'galvanised steel catwalk grating, tight rectangular bars, dark behind',
  container: 'corrugated shipping container side wall with vertical ribs, painted in plain neutral light grey, chipped paint and rust at the edges',
  wood: 'thick weathered horizontal wooden planks with nails and grain',
  scaffold: 'worn construction plywood formwork boards with concrete splashes, horizontal boards',
  wet: 'smooth wet dark concrete with a glossy film of water and drips',
  tire: 'black rubber made of stacked tyre treads, seen flat',
  hazard: 'steel plate painted with wide diagonal yellow and black safety stripes, heavily chipped',
  beam: 'side web of a painted steel I-beam with rivets and a flange line at the top and bottom, plain neutral light grey paint, chipped',
};
for (const [k, d] of Object.entries(tex))
  add('tex', k, '1:1', false, `Seamless tileable game texture, flat frontal view, evenly lit with no shadows cast from outside, filling the whole frame: ${d}. Medium-dark values, fine detail, no objects, no text, no letters.`, { tile: true });

// ── Objets ──
const obj = {
  crate: 'a square heavy wooden cargo crate with metal corner brackets, exact front view, perfectly square outline',
  block: 'a square cast-iron counterweight block with a lifting ring recess, exact front view, perfectly square outline',
  barrel: 'the round end of an old steel oil drum seen exactly face-on, a perfect circle, plain neutral light grey chipped paint',
  spool: 'a big wooden cable drum seen exactly face-on from its round side, a perfect circle of planks with a steel hub',
  tyre: 'a big truck tyre seen exactly face-on, a perfect circle with a dark steel rim',
  ball: 'a battered steel wrecking ball, a perfect sphere, with a short shackle on top',
  cart: 'a rusty riveted steel mine cart body with two small steel wheels, exact side view, empty',
  hook: 'a heavy yellow crane hook block with pulleys, exact front view',
  roller: 'a knurled steel cylinder roller seen exactly end-on, a perfect circle with a central axle',
  cone: 'a dirty orange traffic cone with reflective bands',
  drum: 'a standing steel oil drum with dents, side view',
  barrier: 'a concrete road barrier with chipped yellow stripes, side view',
  forklift: 'a parked worn yellow forklift truck, exact side view',
  floodlight: 'a tall construction floodlight mast with four lamps switched on, warm light, full height side view',
  lamp: 'a tall harbour street lamp with one glowing sodium bulb, full height side view',
  ladle: 'a hanging foundry ladle filled with glowing molten steel, on two hooks, side view',
  furnace: 'a riveted blast furnace door glowing bright orange inside, front view',
  scaffolding: 'a tall section of steel tube scaffolding with wooden decks and diagonal braces, exact front view, see-through gaps transparent',
  girders: 'a neat stack of steel I-beams with straps, side view',
  tyres: 'a pile of old tyres, side view',
  crane: 'a tall yellow tower crane with a long jib and a hanging cable, full view from far away, exact side view, thin lattice with transparent gaps',
  gantry: 'a huge harbour ship-to-shore gantry crane, dark blue paint, exact side view, transparent gaps between beams',
  signboard: 'a blank rusty steel sign panel on two posts, no text, front view',
  arrow: 'a construction-site arrow board made of glowing amber bulbs forming one arrow pointing right, on a stand, front view',
  generator: 'an industrial dynamo generator with copper windings visible, a dial and thick cables, side view',
  tarp: 'a blue tarpaulin tied over a pile of goods with ropes, side view',
};
for (const [k, d] of Object.entries(obj))
  add('obj', k, k === 'crane' || k === 'gantry' ? '16:9' : ['floodlight', 'lamp', 'scaffolding'].includes(k) ? '9:16' : '1:1', true, `Single game sprite: ${d}. Isolated on a transparent background, no ground, no cast shadow, whole object visible and centred, filling most of the frame. Lit from the upper left. ${STYLE}`);

// ── Moto et pilote : les parties peintes sont en vert pur, recolorées dans le jeu ──
const GREEN = 'Every painted plastic panel is a flat pure chroma green (#00FF00) with soft shading; all metal, rubber and leather stays neutral grey and black, with no other green anywhere.';
const bikes = {
  puce: 'a light, slim 125cc trials motorcycle with a very low narrow seat, tiny tank, thin tubular frame and small single-cylinder engine',
  mistral: 'an athletic 250cc trials motorcycle with a sculpted tank, short seat, aluminium frame and compact engine',
  mule: 'a stocky, muscular 450cc scrambler motorcycle with a wide tank, thick frame, big finned engine and a short high exhaust',
};
for (const [k, d] of Object.entries(bikes)) {
  add('bike', `${k}-body`, '1:1', true, `Game sprite of the main body of ${d}, exact side view, facing right, perfectly level. The two wheels, the front fork legs and the rear swingarm are completely absent, as if removed for separate animation: only frame, engine, tank, seat, mudguards, exhaust and handlebar remain. ${GREEN} Isolated on a transparent background, no shadow, no text, no logo.`);
  add('bike', `${k}-full`, '4:3', true, `Studio side view of ${d}, complete with both spoked wheels and knobbly tyres, facing right, perfectly level. ${GREEN} Isolated on a transparent background, no shadow, no text, no logo.`);
}
const wheels = {
  spokes: 'with thin steel spokes and a silver rim',
  mags: 'with five thick cast alloy spokes, dark grey',
  disc: 'with a solid brushed-metal disc cover and bolts',
  rusty: 'with bent rusty spokes and a patched rim',
  neon: 'with a glowing white ring inside a black rim',
};
for (const [k, d] of Object.entries(wheels))
  add('bike', `wheel-${k}`, '1:1', true, `Game sprite of one trials motorcycle wheel seen exactly side-on: a perfect circle, knobbly black off-road tyre, ${d}. Fills the frame, hub exactly in the centre. Isolated on a transparent background, no shadow, no text.`);
add('pilot', 'parts', '1:1', true, `Game character paper-doll sheet for a trials motorcycle rider seen exactly from the side, facing right. Six separate body parts laid out in a clean grid with wide empty gaps, not touching each other: (1) torso in a padded riding jacket without arms, head or legs, (2) upper arm in jacket sleeve, (3) forearm with a black glove closed as if holding a handlebar, (4) thigh in riding trousers, (5) shin with a knee guard and a tall motocross boot, (6) neck guard. Each limb is vertical. The fabric of jacket and trousers is flat pure chroma green (#00FF00) with soft shading; gloves, boots and padding are neutral dark grey. Isolated on a transparent background, no shadow, no text.`);
const helmets = {
  open: 'an open-face retro motorcycle helmet with a short peak',
  cross: 'a motocross helmet with a long peak and chin bar, with a very large face opening',
  hardhat: 'a construction hard hat with a chin strap and a small front lamp',
  welder: 'a welding mask flipped up on top of a leather cap',
  diver: 'an old brass diving helmet with its round front window wide open',
};
for (const [k, d] of Object.entries(helmets))
  add('pilot', `helmet-${k}`, '1:1', true, `Game sprite: ${d}, empty, seen in three-quarter view facing right and slightly toward the viewer. The face opening is a clean, empty, fully transparent hole where a face will be added. ${k === 'diver' || k === 'welder' ? 'Natural worn materials.' : 'The shell is flat pure chroma green (#00FF00) with soft shading and highlights; other parts are neutral dark grey.'} Isolated on a transparent background, no shadow, no text.`);

// ── Illustrations d'interface ──
add('ui', 'title', '16:9', false, `Key art for a video game: a single long shipping container hangs from crane cables, slightly tilted, in the upper middle of the frame, its corrugated side clean and empty, painted deep oxide red. Below it, on a wet quay, two trials motorcycles without riders stand face to face, the left one crane-yellow, the right one tarpaulin-blue. ${WORLD.docks}. Wide calm dark area on the left third. ${STYLE}`);
add('ui', 'garage', '16:9', false, `Background for a garage menu: the inside of a small motorcycle workshop built in a shipping container, workbench, hanging tools, one strong lamp lighting an empty round metal turntable in the centre-right, the rest in shadow, open door on the left showing the port at dusk. Eye-level frontal view. ${STYLE}`);
for (const w of Object.keys(WORLD)) add('ui', `world-${w}`, '16:9', false, `Wide illustrated establishing shot for a game chapter: ${WORLD[w]}. A dangerous improvised motorcycle track of ramps, beams and gaps crosses the whole scene from left to right. ${STYLE}`);
add('ui', 'medals', '16:9', true, `Three separate round medals side by side with wide gaps, made from machined motorcycle sprockets: the left one polished gold, the middle one brushed silver, the right one warm bronze, each with an empty smooth centre. Exact front view. Isolated on a transparent background, no ribbon, no text.`);

export const IMAGES = list;

// ── Musiques Lyria 3 (Pro, titres complets) ──
const M = 'Instrumental only, no vocals. Steady tempo, no long intro, consistent energy so that it can loop. ';
export const MUSIC = {
  menu: M + 'Warm, slightly dusty instrumental for a video game main menu set in a harbour at dusk: slow swaggering blues-rock groove at 84 BPM, slide guitar, upright bass, brushed drums played on metal objects, distant ship horn textures, accordion touches. About 2 minutes.',
  garage: M + 'Original relaxed instrumental for a motorcycle workshop menu, 92 BPM: warm electric piano chords, round bass guitar, soft shuffling drums, light metallic tool percussion, a small whistled-sounding synth melody. About 2 minutes.',
  docks: M + 'Driving stoner-rock and surf instrumental at 128 BPM for a motorcycle race through a container port: fuzzy bass riff, twangy baritone guitar, tight drums, metallic percussion on containers. About 2 minutes 30.',
  foundry: M + 'Heavy industrial groove at 118 BPM for a race through a steel foundry: distorted bass synth, anvil hits, pistons as percussion, low brass, tense and hot, with a memorable riff. About 2 minutes 30.',
  skyline: M + 'Tense high-altitude electronic rock at 134 BPM for a race on a skyscraper building site in a storm: pulsing analog arpeggio, tremolo guitar, big toms, wide airy pads, exhilarating. About 2 minutes 30.',
  coop: M + 'Clever, bouncy puzzle-cooperation groove at 104 BPM: two instruments answering each other like two friends, a baritone guitar on one side and a clarinet on the other, clockwork percussion, light bass. About 2 minutes.',
};
export const JINGLES = {
  victory: 'Instrumental only, no vocals. Short triumphant finish jingle for a motorcycle game: brass and electric guitar hit, big drums, ends cleanly after about 6 seconds, then silence.',
  defeat: 'Instrumental only, no vocals. Short humorous losing jingle for a motorcycle game: descending trombone and a spluttering engine-like bass, ends cleanly after about 5 seconds, then silence.',
};
