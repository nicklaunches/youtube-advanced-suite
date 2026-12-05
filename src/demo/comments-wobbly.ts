import type { DemoComment, DemoCommentTone } from "./types.ts";

interface Extra {
  likes?: number;
  hearted?: boolean;
  replies?: readonly string[];
  owner?: string;
}

const c = (videoIndex: number, tone: DemoCommentTone, text: string, extra: Extra = {}): DemoComment => ({
  videoIndex,
  tone,
  text,
  ...(extra.likes === undefined ? {} : { likes: extra.likes }),
  ...(extra.hearted ? { hearted: true } : {}),
  ...(extra.replies ? { replies: extra.replies } : {}),
  ...(extra.owner ? { ownerReply: extra.owner } : {}),
});

/** Comment threads for the home repair channel. `videoIndex` points into `WOBBLY_TABLE_WORKSHOP.videos`. */
export const WOBBLY_COMMENTS: readonly DemoComment[] = [
  c(0, "question", "Do you need a special bit for the hinge screws or will a normal cross head do?", {
    likes: 6,
    owner: "A normal cross head is fine, just use the right size so it does not chew the head.",
    hearted: true,
  }),
  c(0, "timestamp", "4:10 is the screw hole trick, saved my kitchen", { likes: 14 }),
  c(0, "praise", "Ten minutes and my door closes properly. Thank you."),
  c(1, "reaction", "That wedge trick is so satisfying", { likes: 21, hearted: true }),
  c(1, "question", "Does the glue need to be waterproof for a chair used outside?", {
    likes: 4,
    owner: "Yes, use an exterior grade glue for anything that lives outdoors.",
  }),
  c(1, "praise", "My dining chairs are saved. Thirty eight seconds well spent."),
  c(2, "praise", "Fixed my kitchen tap in the time it took to watch this. The cartridge tip was gold.", {
    likes: 47,
    hearted: true,
  }),
  c(2, "question", "My tap still drips a little at the handle after changing the washer. What next?", {
    likes: 10,
    owner: "Check the small o ring under the handle. It is cheap and the usual culprit once the washer is good.",
    hearted: true,
  }),
  c(2, "timestamp", "6:20 for turning off the water, I forgot that step the first time"),
  c(
    2,
    "correction",
    "At 3:30 you say anticlockwise to loosen, on some older taps the thread is reversed, so test gently.",
    {
      likes: 12,
      owner: "Good warning, thank you. I will mention it in the description.",
    },
  ),
  c(2, "criticism", "Would have liked a close up of the cartridge being removed."),
  c(3, "question", "How do you get the paint out of the pulley groove without damaging it?", {
    likes: 5,
    replies: ["A small flat screwdriver and patience, worked for me."],
  }),
  c(3, "praise", "Sash windows are a mystery to most people, you made it a one afternoon job."),
  c(3, "criticism", "The camera is too shaky near the end."),
  c(4, "praise", "The floorboard stopped squeaking at last after years. Talcum powder and a screw, who knew.", {
    likes: 188,
    hearted: true,
  }),
  c(4, "question", "Will it work on stairs, where I cannot get under the board?", {
    likes: 63,
    owner: "Yes, the same screw from above works. Pre drill and fill the hole. There is a short section at 5:40.",
    hearted: true,
    replies: ["Worked on my stairs too."],
  }),
  c(4, "timestamp", "5:40 for stairs, 7:15 for the finish", { likes: 54 }),
  c(4, "reaction", "I have been living with that squeak for six years 😂", { likes: 72 }),
  c(
    4,
    "correction",
    "You mention finding the joist with a magnet. A stud finder is a safer way if the board has screws already.",
    {
      likes: 9,
      owner: "Good point. I use a magnet because it is quick, but a stud finder is better in many floors.",
    },
  ),
  c(4, "criticism", "Good, but the music got in the way when you were speaking.", { likes: 3 }),
  c(5, "reaction", "Sanding the edge made all the difference, mine closes smoothly now", { likes: 11 }),
  c(5, "question", "Is it better to plane the top or the latch side of the door?", { likes: 3 }),
  c(6, "praise", "Rebuilding the slide from scraps is the kind of video I come here for.", {
    likes: 19,
    hearted: true,
  }),
  c(6, "question", "What wood did you use for the runner? It looks like pine.", {
    owner: "Offcuts of a soft wood. Hardwood lasts longer but pine is fine for a drawer that sees light use.",
  }),
  c(6, "timestamp", "9:05 how you checked the drawer was square", { likes: 7 }),
  c(6, "criticism", "A list of tools and sizes in the description would help."),
  c(7, "reaction", "Respect for saving the old hammer instead of buying a new one", { likes: 8 }),
  c(7, "question", "How tight should the wedge be before the glue goes in?", { likes: 2 }),
  c(7, "criticism", "A touch slow in the middle, but I still learned something."),
  c(8, "praise", "The mud and tape sequence is the clearest I have seen. Hole gone.", { likes: 27, hearted: true }),
  c(8, "question", "How long should you wait between coats?", {
    likes: 6,
    replies: ["Until it is dry to the touch and a bit lighter in colour, usually overnight."],
  }),
  c(8, "timestamp", "7:50 feathering the edges", { likes: 10 }),
  c(8, "correction", "Self adhesive mesh patches work better than the paper tape for holes this big.", { likes: 4 }),
  c(9, "reaction", "Toothpicks and glue forever", { likes: 5 }),
  c(10, "question", "My toilet seat bolts are rusted. Any tip for getting them out?", {
    likes: 3,
    owner: "Penetrating oil for a few minutes, then a hacksaw blade between the seat and the bowl as a last resort.",
  }),
  c(10, "criticism", "A bit long for such a simple job."),
  c(11, "praise", "Sliding doors have driven me crazy for years. Now it glides.", { likes: 15 }),
  c(11, "timestamp", "5:25 how to lift the door off the track", { likes: 6 }),
];
