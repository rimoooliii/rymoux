import { nebulae, type Nebula } from "../web/nebulae/list.js";

import { english } from "../i18n/english.js";
import type { Label } from "../i18n/index.js";

function label(zh: Label) {
  return { zh, en: english[zh] as string };
}

export const sky: Nebula[] = [...nebulae.map(item => ({ ...item, zoom: 1.16 })),
  {
    id: "rho", name: label("蛇夫座 ρ 云团"), number: "", constellation: label("蛇夫座"),
    source: "https://esawebb.org/images/weic2316a/", credit: "NASA, ESA, CSA, STScI, K. Pontoppidan (STScI), A. Pagan (STScI)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.2,
  },
  {
    id: "casa", name: label("仙后座 A 超新星遗迹"), number: "", constellation: label("仙后座"),
    source: "https://esawebb.org/images/weic2330a/", credit: "NASA, ESA, CSA, STScI, D. Milisavljevic (Purdue University), T. Temim (Princeton University), I. De Looze (University of Gent)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.2,
  },
  {
    id: "protostar", name: label("原恒星"), number: "LDN 1527", constellation: label("金牛座"),
    source: "https://esawebb.org/images/weic2219a/", credit: "NASA, ESA, CSA, and STScI, J. DePasquale (STScI)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.2,
  },
  {
    id: "serpens", name: label("巨蛇座星云"), number: "", constellation: label("巨蛇座"),
    source: "https://esawebb.org/images/weic2415a/", credit: "NASA, ESA, CSA, STScI, K. Pontoppidan (NASA’s Jet Propulsion Laboratory), J. Green (Space Telescope Science Institute)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.42, // The mosaic has empty corners on both vertical edges.
  },
  {
    id: "ngc604", name: label("恒星形成区"), number: "NGC 604", constellation: label("三角座"),
    source: "https://esawebb.org/images/weic2407a/", credit: "NASA, ESA, CSA, STScI", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.2,
  },
  {
    id: "pismis", name: label("疏散星团"), number: "Pismis 24", constellation: label("天蝎座"),
    source: "https://esawebb.org/images/weic2518a/", credit: "NASA, ESA, CSA, and STScI, A. Pagan (STScI)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.56], zoom: 1.2,
  },
  {
    id: "spider", name: label("红蜘蛛星云"), number: "NGC 6537", constellation: label("人马座"),
    source: "https://esawebb.org/images/potm2510a/", credit: "ESA/Webb, NASA & CSA, J. H. Kastner (Rochester Institute of Technology)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.2,
  },
  {
    id: "ngc346", name: label("恒星形成区"), number: "NGC 346", constellation: label("杜鹃座"),
    source: "https://esawebb.org/images/weic2301a/", credit: "NASA, ESA, CSA, STScI, A. Pagan (STScI)", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.2,
  },
  {
    id: "infrared", name: label("创生之柱（近红外）"), number: "M16", constellation: label("巨蛇座"),
    source: "https://esawebb.org/images/weic2216b/", credit: "NASA, ESA, CSA, STScI; J. DePasquale, A. Koekemoer, A. Pagan (STScI).", licence: "CC BY 4.0",
    page: "nowhere", centre: [0.5, 0.5], zoom: 1.2,
  },
];
