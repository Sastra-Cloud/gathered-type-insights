import { Bricolage_Grotesque, Caveat, Fraunces, Instrument_Serif, Unbounded } from "next/font/google";

// Latin only: the infographic is for English-speaking supporters. Each look names its faces
// through these variables, and the export embeds the files they load.
const fraunces = Fraunces({ variable: "--ig-fraunces", subsets: ["latin"], axes: ["SOFT", "WONK", "opsz"], style: ["normal", "italic"] });
const bricolage = Bricolage_Grotesque({ variable: "--ig-bricolage", subsets: ["latin"], axes: ["opsz", "wdth"] });
const instrument = Instrument_Serif({ variable: "--ig-instrument", subsets: ["latin"], weight: "400", style: ["normal", "italic"] });
const caveat = Caveat({ variable: "--ig-caveat", subsets: ["latin"] });
const unbounded = Unbounded({ variable: "--ig-unbounded", subsets: ["latin"] });

export const infographicFonts = [fraunces, bricolage, instrument, caveat, unbounded].map((font) => font.variable).join(" ");
