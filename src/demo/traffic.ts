import type { DemoCreator } from "./types.ts";

/** Invented places that link to the engineering channel's videos from outside YouTube, written as names, not addresses. */
export const DEMO_EXTERNAL_SITES: readonly string[] = [
  "Garage Builders Forum",
  "Spare Parts Digest newsletter",
  "Hobby Mechanics Board",
  "Weekend Engineering Weekly",
  "Bench Notes blog",
  "Tinkerers Q&A Corner",
  "Shop Floor Chat",
  "Workshop Group Chat",
  "Gearhead Hangout forum",
  "Kitchen Table Physics letter",
  "Old Machines Society board",
  "Apprentice Corner forum",
  "The Spanner Post blog",
  "Homebrew Engineers digest",
  "Loose Hinge Weekly newsletter",
  "Mechanical Minds discussion group",
  "Teachers of Technology forum",
  "Student Study Hall chat",
  "Curious Parents newsletter",
  "Model Makers Meetup board",
  "Auto Hobbyist Roundup",
  "Plumbing Basics message board",
  "Daily Mechanism link roundup",
  "Evening Reading list blog",
];

/** Invented places that link to the home repair channel's videos. */
export const DEMO_EXTERNAL_SITES_WOBBLY: readonly string[] = [
  "Loose Hinge Weekly newsletter",
  "Plumbing Basics message board",
  "Workshop Group Chat",
  "Bench Notes blog",
  "First Flat Owners forum",
  "Curious Parents newsletter",
  "Renters Help Desk board",
  "Evening Reading list blog",
  "Shop Floor Chat",
  "Neighbourhood Swap group",
];

/** Invented creators whose videos are suggested next to the engineering channel's. */
export const DEMO_CREATORS_HOLLOWSHAFT: readonly DemoCreator[] = [
  {
    name: "Rivet and Ratchet",
    videoTitles: [
      "Building a small steam whistle from brass offcuts",
      "Why every mechanic owns the wrong size of socket",
      "A tour of a century-old foundry",
      "Honing a plane iron until it shaves the air",
    ],
  },
  {
    name: "The Slow Machinist",
    videoTitles: [
      "Cutting a thread on a lathe, no shortcuts",
      "Making a gear from a solid disc of bronze",
      "What a micrometer really measures",
      "The quiet joy of a clean chip",
    ],
  },
  {
    name: "Pistons and Pancakes",
    videoTitles: [
      "Rebuilding a lawn mower engine on a kitchen table",
      "What oil colour tells you about an engine",
      "Four stroke or two, explained over breakfast",
    ],
  },
  {
    name: "Concrete Curiosity",
    videoTitles: [
      "Why old bridges outlast new ones",
      "How a dam holds back a lake",
      "The surprising maths of a suspension cable",
      "Walking inside a cooling tower",
    ],
  },
  {
    name: "Lantern Street Engineering",
    videoTitles: [
      "Every kind of valve in a heating system",
      "A boiler room from the 1950s, still running",
      "How a radiator really warms a room",
    ],
  },
  {
    name: "Amber Dial Studio",
    videoTitles: [
      "Servicing a pocket watch at the kitchen counter",
      "Why old clocks need winding on a schedule",
      "Gear trains in a cuckoo clock",
      "The pendulum that taught physics",
    ],
  },
  {
    name: "Slow Spanner Club",
    videoTitles: [
      "Seized bolts and how to free them gently",
      "Torque specs are not suggestions",
      "A first toolbox for under a small budget",
    ],
  },
  {
    name: "Paper Gears Collective",
    videoTitles: [
      "Folding a working paper gearbox",
      "Cardboard crank and slider you can build tonight",
      "Teaching mechanisms with household scraps",
    ],
  },
  {
    name: "Northlight Fabrication",
    videoTitles: [
      "Welding thin sheet without burning through",
      "Bending steel tube for a bike rack",
      "Shop tour: the corner that does everything",
    ],
  },
  {
    name: "Thermal Notes",
    videoTitles: [
      "Why a kettle switches itself off",
      "Insulation explained with two mugs",
      "How a wood stove draws air",
      "Heat pumps in plain language",
    ],
  },
  {
    name: "Hex Key Hour",
    videoTitles: [
      "Flat pack furniture without the frustration",
      "Fasteners you have been using wrong",
      "Setting up a small home workshop",
    ],
  },
  {
    name: "Little Pulley Company",
    videoTitles: [
      "Mechanical advantage with string and a broom",
      "Block and tackle on a kitchen scale",
      "How cranes lift more than they weigh",
    ],
  },
];

/** Invented creators whose videos are suggested next to the home repair channel's. */
export const DEMO_CREATORS_WOBBLY: readonly DemoCreator[] = [
  {
    name: "Plumb and Level",
    videoTitles: [
      "Hanging a door that actually closes",
      "Finding the stud without a gadget",
      "Why your shelf sags and how to stop it",
    ],
  },
  {
    name: "Sawdust on Sundays",
    videoTitles: [
      "Gluing a split chair seat back together",
      "Sharpening a chisel on a budget",
      "A workbench from one sheet of plywood",
      "Planing a sticking drawer",
    ],
  },
  {
    name: "Rental Repair Club",
    videoTitles: [
      "Fixes your landlord will never notice",
      "Filling nail holes before you move out",
      "Silencing a rattling radiator valve",
    ],
  },
  {
    name: "Crooked Door Diaries",
    videoTitles: [
      "A door that swings open on its own",
      "Planing the bottom of a swollen door",
      "Moving a strike plate a few millimetres",
    ],
  },
  {
    name: "Hex Key Hour",
    videoTitles: [
      "Flat pack furniture without the frustration",
      "Fasteners you have been using wrong",
      "Setting up a small home workshop",
    ],
  },
  {
    name: "Glue and Clamp",
    videoTitles: [
      "Which wood glue for which job",
      "Clamping awkward shapes with rope and wedges",
      "Repairing a wobbly table in an evening",
    ],
  },
];

/** Playlist names for the engineering channel. */
export const DEMO_PLAYLISTS_HOLLOWSHAFT: readonly string[] = [
  "Engines and heat",
  "Brakes, clutches and gears",
  "Things in your house, opened up",
  "Locks, keys and security",
  "Valves and flow",
  "Clocks and tiny mechanisms",
  "Shorts: one mechanism a minute",
  "Cars, in order of complexity",
  "Machines in buildings",
  "Start here",
];

/** Playlist names for the home repair channel. */
export const DEMO_PLAYLISTS_WOBBLY: readonly string[] = [
  "Doors and cabinets",
  "Furniture rescue",
  "Walls, floors and stairs",
  "Taps and toilets",
  "Quick fixes under a minute",
];
