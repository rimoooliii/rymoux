// The nebulae behind a new conversation: real images published by ESA/Hubble and ESA/Webb, prepared by
// scripts/nebulae.ts. Names, constellations and credits are those of each image's official page; the credit is shown
// word for word, as the licence (CC BY 4.0) asks.
export interface Nebula {
  id: string;
  name: { zh: string; en: string };
  /** Catalogue number, where it has one of its own. */
  number?: string;
  constellation: { zh: string; en: string };
  /** The image's official page. */
  source: string;
  credit: string;
  licence: "CC BY 4.0";
  /** How it is framed: the point of the picture in the middle of the window, and how much larger than the window it is. */
  centre: [number, number];
  zoom: number;
  /** An object with empty sky around it is shown whole; a landscape fills the window. */
  whole?: boolean;
  /** Its picture is cut off where faint light still lies: none of that goes on beyond the border. */
  bare?: boolean;
  /** Where the page shows through in the light theme: around the object, in the empty sky, or nowhere. */
  page: "around" | "sky" | "nowhere";
  /** What drives the gas outwards, where one thing does: its place in the picture. Without it the gas follows its own threads. */
  heart?: [number, number];
  /** A black hole: its place in the picture, and the radius of its ring as a part of the picture's width. */
  hole?: { x: number; y: number; ring: number };
  /** A second picture its stars come from. */
  sky?: { source: string; credit: string };
}

export const nebulae: Nebula[] = [
  {
    id: "cliffs", name: { zh: "船底座星云“宇宙悬崖”", en: "Cosmic Cliffs, Carina Nebula" }, number: "NGC 3324", constellation: { zh: "船底座", en: "Carina" },
    source: "https://esawebb.org/images/weic2205a/", credit: "NASA, ESA, CSA, and STScI", licence: "CC BY 4.0",
    page: "sky", centre: [0.5, 0.45], zoom: 1.32,
  },
  {
    id: "ring", name: { zh: "环状星云", en: "Ring Nebula" }, number: "M57", constellation: { zh: "天琴座", en: "Lyra" },
    source: "https://esahubble.org/images/heic1310a/", credit: "NASA, ESA, and C. Robert O’Dell (Vanderbilt University).", licence: "CC BY 4.0",
    page: "around", centre: [0.5, 0.49], zoom: 1.55, heart: [0.5, 0.49], whole: true,
  },
  {
    id: "m87", name: { zh: "M87 黑洞", en: "M87 Black Hole" }, number: "M87*", constellation: { zh: "室女座", en: "Virgo" },
    source: "https://www.eso.org/public/images/eso1907a/", credit: "EHT Collaboration", licence: "CC BY 4.0",
    sky: { source: "https://esahubble.org/images/heic0815f/", credit: "NASA, ESA, and the Hubble Heritage Team (STScI/AURA) Acknowledgment: P. Cote (Herzberg Institute of Astrophysics) and E. Baltz (Stanford University)" },
    page: "around", centre: [0.5, 0.5], zoom: 1.72, whole: true, hole: { x: 0.5, y: 0.5, ring: 0.126 },
  },
  {
    id: "pillars", name: { zh: "创生之柱", en: "Pillars of Creation" }, number: "M16", constellation: { zh: "巨蛇座尾部", en: "Serpens Cauda" },
    source: "https://esahubble.org/images/heic1501a/", credit: "NASA, ESA/Hubble and the Hubble Heritage Team", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.44, 0.5], zoom: 1.2,
  },
  {
    id: "southern", name: { zh: "南环星云", en: "Southern Ring Nebula" }, number: "NGC 3132", constellation: { zh: "船帆座", en: "Vela" },
    source: "https://esawebb.org/images/weic2207b/", credit: "NASA, ESA, CSA, STScI, and the Webb ERO Production Team", licence: "CC BY 4.0",
    page: "around", centre: [0.5, 0.47], zoom: 1.5, heart: [0.5, 0.47], whole: true,
  },
  {
    id: "helix", name: { zh: "螺旋星云", en: "Helix Nebula" }, number: "NGC 7293", constellation: { zh: "宝瓶座", en: "Aquarius" },
    source: "https://esahubble.org/images/opo0432d/", credit: "NASA, ESA, C.R. O'Dell (Vanderbilt University), and M. Meixner, P. McCullough, and G. Bacon ( Space Telescope Science Institute)", licence: "CC BY 4.0",
    page: "around", centre: [0.48, 0.5], zoom: 1.6, heart: [0.49, 0.5], whole: true,
  },
  {
    id: "butterfly", name: { zh: "蝴蝶星云", en: "Butterfly Nebula" }, number: "NGC 6302", constellation: { zh: "天蝎座", en: "Scorpius" },
    source: "https://esahubble.org/images/heic2011b/", credit: "NASA, ESA, and J. Kastner (RIT)", licence: "CC BY 4.0",
    page: "around", centre: [0.48, 0.5], zoom: 1.35, heart: [0.5, 0.5], whole: true,
  },
  {
    id: "crab", name: { zh: "蟹状星云", en: "Crab Nebula" }, number: "M1", constellation: { zh: "金牛座", en: "Taurus" },
    source: "https://esahubble.org/images/heic0515a/", credit: "NASA, ESA and Allison Loll/Jeff Hester (Arizona State University). Acknowledgement: Davide De Martin (ESA/Hubble)", licence: "CC BY 4.0",
    page: "around", centre: [0.5, 0.48], zoom: 1.35, heart: [0.5, 0.5], whole: true,
  },
  {
    id: "orion", name: { zh: "猎户座星云", en: "Orion Nebula" }, number: "M42", constellation: { zh: "猎户座", en: "Orion" },
    source: "https://esahubble.org/images/heic0601a/", credit: "NASA, ESA, M. Robberto ( Space Telescope Science Institute/ESA) and the Hubble Space Telescope Orion Treasury Project Team", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.45, 0.42], zoom: 1.2,
  },
  {
    id: "tarantula", name: { zh: "狼蛛星云", en: "Tarantula Nebula" }, number: "30 Doradus", constellation: { zh: "剑鱼座", en: "Dorado" },
    source: "https://esawebb.org/images/weic2212a/", credit: "NASA, ESA, CSA, and STScI", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.25,
  },
  {
    id: "horsehead", name: { zh: "马头星云", en: "Horsehead Nebula" }, number: "Barnard 33", constellation: { zh: "猎户座", en: "Orion" },
    source: "https://esahubble.org/images/heic1307a/", credit: "NASA, ESA, and the Hubble Heritage Team (AURA/STScI)", licence: "CC BY 4.0",
    page: "around", centre: [0.5, 0.42], zoom: 1.2,
  },
  {
    id: "lagoon", name: { zh: "礁湖星云", en: "Lagoon Nebula" }, number: "M8", constellation: { zh: "人马座", en: "Sagittarius" },
    source: "https://esahubble.org/images/heic1808a/", credit: "NASA, ESA, STScI", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.42], zoom: 1.2,
  },
  {
    id: "veil", name: { zh: "面纱星云", en: "Veil Nebula" }, number: "NGC 6960", constellation: { zh: "天鹅座", en: "Cygnus" },
    source: "https://esahubble.org/images/heic1520a/", credit: "NASA, ESA, Hubble Heritage Team", licence: "CC BY 4.0",
    page: "around", centre: [0.5, 0.5], zoom: 1.25,
  },
  {
    id: "catseye", name: { zh: "猫眼星云", en: "Cat's Eye Nebula" }, number: "NGC 6543", constellation: { zh: "天龙座", en: "Draco" },
    source: "https://esahubble.org/images/heic0414a/", credit: "ESA, NASA, HEIC and The Hubble Heritage Team (STScI/AURA)", licence: "CC BY 4.0",
    page: "around", centre: [0.5, 0.5], zoom: 1.45, heart: [0.5, 0.5], whole: true,
  },
  {
    id: "bubble", name: { zh: "气泡星云", en: "Bubble Nebula" }, number: "NGC 7635", constellation: { zh: "仙后座", en: "Cassiopeia" },
    source: "https://esahubble.org/images/heic1608a/", credit: "NASA, ESA, Hubble Heritage Team", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.55, 0.5], zoom: 1.2, heart: [0.45, 0.42],
  },
  {
    id: "rho", name: { zh: "蛇夫座 ρ 云团", en: "Rho Ophiuchi Cloud Complex" }, constellation: { zh: "蛇夫座", en: "Ophiuchus" },
    source: "https://esawebb.org/images/weic2316a/", credit: "NASA, ESA, CSA, STScI, K. Pontoppidan (STScI), A. Pagan (STScI)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.44], zoom: 1.2,
  },
  {
    id: "casa", name: { zh: "仙后座 A 超新星遗迹", en: "Supernova Remnant Cassiopeia A" }, number: "Cas A", constellation: { zh: "仙后座", en: "Cassiopeia" },
    source: "https://esawebb.org/images/weic2330a/", credit: "NASA, ESA, CSA, STScI, D. Milisavljevic (Purdue University), T. Temim (Princeton University), I. De Looze (University of Gent)", licence: "CC BY 4.0",
    page: "around", centre: [0.48, 0.47], zoom: 1.4, heart: [0.48, 0.47], whole: true, bare: true,
  },
  {
    id: "protostar", name: { zh: "原恒星", en: "Protostar" }, number: "LDN 1527", constellation: { zh: "金牛座", en: "Taurus" },
    source: "https://esawebb.org/images/weic2219a/", credit: "NASA, ESA, CSA, and STScI, J. DePasquale (STScI)", licence: "CC BY 4.0",
    page: "around", centre: [0.5, 0.5], zoom: 1.3, heart: [0.5, 0.5], whole: true,
  },
  {
    id: "serpens", name: { zh: "巨蛇座星云", en: "Serpens Nebula" }, constellation: { zh: "巨蛇座尾部", en: "Serpens Cauda" },
    source: "https://esawebb.org/images/weic2415a/", credit: "NASA, ESA, CSA, STScI, K. Pontoppidan (NASA’s Jet Propulsion Laboratory), J. Green (Space Telescope Science Institute)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.2,
  },
  {
    id: "ngc604", name: { zh: "恒星形成区", en: "Star-forming Region" }, number: "NGC 604", constellation: { zh: "三角座", en: "Triangulum" },
    source: "https://esawebb.org/images/weic2407a/", credit: "NASA, ESA, CSA, STScI", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.55, 0.5], zoom: 1.2,
  },
  {
    id: "pismis", name: { zh: "疏散星团", en: "Open Cluster" }, number: "Pismis 24", constellation: { zh: "天蝎座", en: "Scorpius" },
    source: "https://esawebb.org/images/weic2518a/", credit: "NASA, ESA, CSA, and STScI, A. Pagan (STScI)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.68], zoom: 1.2,
  },
  {
    id: "spider", name: { zh: "红蜘蛛星云", en: "Red Spider Nebula" }, number: "NGC 6537", constellation: { zh: "人马座", en: "Sagittarius" },
    source: "https://esawebb.org/images/potm2510a/", credit: "ESA/Webb, NASA & CSA, J. H. Kastner (Rochester Institute of Technology)", licence: "CC BY 4.0",
    page: "around", centre: [0.52, 0.48], zoom: 1.5, heart: [0.52, 0.48], whole: true, bare: true,
  },
  {
    id: "n346", name: { zh: "恒星形成区", en: "Star-forming Region" }, number: "NGC 346", constellation: { zh: "杜鹃座", en: "Tucana" },
    source: "https://esawebb.org/images/weic2301a/", credit: "NASA, ESA, CSA, STScI, A. Pagan (STScI)", licence: "CC BY 4.0",
    page: "around", centre: [0.5, 0.48], zoom: 1.2,
  },
  {
    id: "webbpillars", name: { zh: "创生之柱（近红外）", en: "Pillars of Creation, Near-infrared" }, number: "M16", constellation: { zh: "巨蛇座尾部", en: "Serpens Cauda" },
    source: "https://esawebb.org/images/weic2216b/", credit: "NASA, ESA, CSA, STScI; J. DePasquale, A. Koekemoer, A. Pagan (STScI).", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.55, 0.36], zoom: 1.2,
  },
];
