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

/** Comment threads for the engineering channel. `videoIndex` points into `HOLLOWSHAFT_LAB.videos`. */
export const HOLLOWSHAFT_COMMENTS: readonly DemoComment[] = [
  c(0, "question", "Does the jiggle top weight change the cooking pressure or just how loud it is?", {
    likes: 14,
    owner:
      "It sets the pressure. Heavier weight, higher pressure before it lifts and vents. The jiggle is just that vent working.",
    hearted: true,
  }),
  c(0, "timestamp", "6:41 is where I finally understood why the lid cannot open. Rewatched it three times.", {
    likes: 31,
  }),
  c(0, "praise", "My grandmother had one of these and never once explained it. Thank you for doing it properly.", {
    likes: 22,
    hearted: true,
  }),
  c(
    0,
    "correction",
    "Small thing, the valve at 4:10 is called a pressure limiting valve in most manuals, not a release valve.",
    {
      likes: 5,
      owner: "Fair point. Naming varies by maker, I will add it to the pinned comment.",
    },
  ),
  c(0, "reaction", "I have been afraid of mine for years. Not anymore."),
  c(1, "reaction", "Zipper teeth in slow motion is weirdly relaxing", { likes: 48 }),
  c(1, "question", "So why does mine split open at the bottom after a few months?", {
    likes: 9,
    replies: ["Usually the slider wears out and opens up, not the teeth. Replacing the slider fixes it."],
  }),
  c(1, "praise", "Half a minute and I learned more than from a whole page of instructions."),
  c(2, "question", "What happens if one of the two springs breaks and the other stays? Can it still lift?", {
    likes: 37,
    owner: "The door gets very heavy at once and the remaining spring is overloaded. Do not use it, call someone.",
    hearted: true,
  }),
  c(2, "timestamp", "3:12 the winding cone animation made it click for me", { likes: 18 }),
  c(2, "praise", "Garage door springs always scared me. This made them feel like a puzzle instead.", { likes: 11 }),
  c(
    2,
    "correction",
    "At 7:30 you say the spring stores torque. Technically it stores energy, torque is what it applies.",
    {
      likes: 8,
      replies: ["Agreed, but torque is the natural way to say it for a torsion spring."],
    },
  ),
  c(2, "criticism", "Would have liked a bit about how to safely release the tension, not just how it works."),
  c(3, "reaction", "Mine has been running for a week. Watched this, lifted the lid, bent the float arm. Fixed.", {
    likes: 63,
    hearted: true,
  }),
  c(3, "question", "Is the float in a cistern the same idea as the carburettor float in an old engine?", {
    likes: 12,
    owner: "Same idea. A float closes a valve when the level is right. The carburettor video is on the list.",
  }),
  c(3, "timestamp", "5:55 the siphon part is the best explanation I have seen", { likes: 20 }),
  c(3, "praise", "Never thought I would enjoy a toilet video this much."),
  c(3, "criticism", "Music is a bit loud over the explanation in the middle section."),
  c(4, "reaction", "Short and perfect", { likes: 6 }),
  c(4, "question", "What is the difference between a check valve and a backflow preventer?", {
    likes: 4,
    replies: ["A backflow preventer is basically a more careful check valve set with a test port and rules."],
  }),
  c(4, "praise", "These thirty second ones are underrated."),
  c(5, "praise", "The way you showed the spider gears turning only when one wheel slows down. Brilliant.", {
    likes: 142,
    hearted: true,
  }),
  c(
    5,
    "question",
    "How does a limited slip differential decide when to lock? Is it a clutch pack or something cleverer?",
    {
      likes: 56,
      owner:
        "Several designs. A clutch pack with springs is the common one, there are also gear based ones. Could be a video of its own.",
      hearted: true,
      replies: ["Please do that video."],
    },
  ),
  c(5, "timestamp", "9:02 to 10:00 is the whole thing in one minute", { likes: 71 }),
  c(
    5,
    "correction",
    "At 12:20 the ring gear should be turning the other way in the cutaway. Looks like the arrow is flipped.",
    {
      likes: 27,
      owner: "You are right, that arrow is reversed in the animation. Thank you, I have noted it in the description.",
      hearted: true,
    },
  ),
  c(5, "reaction", "I drive a truck and never knew any of this. Mind blown.", { likes: 44 }),
  c(5, "criticism", "Great content but too many ads in the middle of an explanation about gears."),
  c(5, "question", "Why do tyres on one side wear faster with a worn differential?", { likes: 8 }),
  c(6, "praise", "Watching the escapement is the most calming thing on the internet.", { likes: 88, hearted: true }),
  c(6, "timestamp", "4:48 the pallet fork locking the escape wheel, I could watch that all day", { likes: 40 }),
  c(6, "question", "What keeps the balance wheel swinging at the same rate when the spring unwinds?", {
    likes: 33,
    owner:
      "The hairspring and balance set the rate, not the mainspring. The escapement only gives it a small push each swing.",
    hearted: true,
  }),
  c(
    6,
    "correction",
    "Isochronism is only approximately true, which is why watches get regulated in several positions.",
    {
      likes: 15,
      replies: ["Yes, and why a good watch is adjusted hanging and lying flat."],
    },
  ),
  c(
    6,
    "praise",
    "I repair clocks as a hobby and this is the clearest explanation I have seen of the lever escapement.",
  ),
  c(6, "criticism", "The animation is great but I wish you had named every part on screen."),
  c(7, "reaction", "Now I cannot unhear it", { likes: 19 }),
  c(7, "question", "Is the clicking louder on purpose in cheap ones?", {
    owner:
      "Mostly it is how the pawl is shaped and what it bounces against. Quiet ones use a spring loaded pawl with softer contact.",
  }),
  c(7, "praise", "Love how short this is"),
  c(
    8,
    "question",
    "If the flame is burning that fast, what stops the whole thing from moving forward through the engine?",
    {
      likes: 52,
      owner:
        "The air speed through the combustor is higher than the flame speed, and the flame holds in a sheltered pocket. Chapter three covers it.",
      hearted: true,
    },
  ),
  c(8, "timestamp", "11:15 the can type combustor cutaway looks like a sculpture", { likes: 23 }),
  c(8, "praise", "Easily the best jet engine explainer on the platform. Please keep going.", {
    likes: 61,
    hearted: true,
  }),
  c(
    8,
    "correction",
    "The bypass ratio at 15:40 is shown as 6 to 1 for that engine, I think the real number is closer to 9.",
    {
      likes: 12,
      owner:
        "That figure was an illustrative one for the animation, not an exact engine. I will make that clearer next time.",
    },
  ),
  c(8, "reaction", "Compressor stall sounds terrifying", { likes: 9 }),
  c(8, "criticism", "A bit too long on the intro, could start at the engine straight away."),
  c(9, "question", "Do modern digital thermostats still use any of this?", {
    likes: 6,
    replies: ["Some line voltage ones still do, the rest use a sensor and a chip."],
  }),
  c(9, "reaction", "My house has one of these and it works fine after fifty years"),
  c(9, "criticism", "Not your best, felt like you rushed the end.", { likes: 2 }),
  c(10, "question", "How do you adjust the speed on those little valves on the side?", { likes: 17 }),
  c(10, "praise", "My shop door closer was slamming and now I know which screw to turn. Thanks!", {
    likes: 24,
    hearted: true,
  }),
  c(10, "reaction", "Oil in a box with a spring. Genius."),
  c(11, "praise", "The way the exhaust gas drives the compressor on the same shaft, I never got it until now.", {
    likes: 74,
    hearted: true,
  }),
  c(11, "question", "Why does the turbo need oil and also coolant on some cars?", {
    likes: 29,
    owner:
      "Oil lubricates the bearing at very high speed. Coolant carries away heat from the housing so the oil does not cook.",
  }),
  c(11, "timestamp", "8:20 for anyone wondering why it whistles", { likes: 35 }),
  c(11, "correction", "Twin scroll was explained as two turbines. It is one turbine with a divided housing.", {
    likes: 19,
    owner: "Yes, you are right, one turbine wheel with two separate inlets. I misspoke there.",
    hearted: true,
  }),
  c(11, "criticism", "The comparison to a supercharger was too short, I came for that."),
  c(11, "reaction", "I should have watched this before buying a used turbo car 😅"),
  c(12, "question", "How did the exchange know which number you were dialling from the pulses?", {
    likes: 22,
    owner:
      "Each pulse stepped a selector one position. Ten pulses meant zero. The video follows a call through a step by step switch.",
    hearted: true,
  }),
  c(12, "praise", "I remember dialling like this. Seeing the governor at work is a lovely memory.", { likes: 30 }),
  c(12, "timestamp", "6:05 the spring speed regulator is clever"),
  c(12, "criticism", "Wish you had shown a bit of the exchange side more closely."),
  c(13, "reaction", "Every pen on my desk looks different now", { likes: 41 }),
  c(13, "question", "Why does the ball sometimes stop rolling and the pen skips?", {
    likes: 10,
    replies: ["Usually dried ink or a dust particle in the socket."],
  }),
  c(13, "praise", "Twenty two seconds. Perfect."),
  c(14, "praise", "A heat engine you can run on a cup of tea. That alone deserves a subscription.", {
    likes: 164,
    hearted: true,
  }),
  c(14, "question", "Why does the displacer not do any work itself?", {
    likes: 38,
    owner: "It only moves the gas between the hot and cold sides. The power piston is the one that gets pushed.",
    hearted: true,
  }),
  c(14, "timestamp", "13:50 the regenerator part is where it clicked for me", { likes: 49 }),
  c(14, "correction", "The efficiency figure at 17:05 should say Carnot limit, not typical efficiency.", {
    likes: 14,
    owner: "True, that is an upper bound. I will pin a correction.",
  }),
  c(14, "reaction", "I built one from a tin can after this and it actually spun!", { likes: 96, hearted: true }),
  c(14, "criticism", "Would love a longer build section with the dimensions."),
  c(14, "question", "Could this run off a campfire at a campsite?", {
    replies: ["Yes, it works with any heat source, just bigger temperature difference means faster."],
  }),
  c(15, "praise", "Calling it a heat pump with a door is such a good way to say it.", { likes: 58, hearted: true }),
  c(15, "question", "Why is the freezer compartment at the top in older models?", { likes: 15 }),
  c(15, "timestamp", "7:10 the expansion valve moment", { likes: 11 }),
  c(15, "reaction", "Now I know why the back of my fridge is warm. I thought it was broken."),
  c(15, "correction", "Refrigerant R12 was phased out long ago, the one you show is not used in new fridges.", {
    likes: 7,
    owner: "Correct, the animation used a generic refrigerant. Modern ones are different compounds.",
  }),
  c(16, "reaction", "Can openers are the best proof that levers rule the world", { likes: 3 }),
  c(16, "criticism", "Too short to explain why the cutting wheel stays sharp."),
  c(
    17,
    "praise",
    "I teach high school physics and showed this to my class. Several students asked for more videos like it.",
    {
      likes: 412,
      hearted: true,
    },
  ),
  c(17, "question", "Why can't a hydraulic jack lift forever if the fluid is incompressible?", {
    likes: 198,
    owner:
      "It can only lift as far as the piston stroke times the number of pumps, and the reservoir has finite fluid. Chapter two has the numbers.",
    hearted: true,
    replies: ["And the seals eventually leak under high pressure."],
  }),
  c(17, "timestamp", "5:34 the force multiplication, 10:12 the check valves", { likes: 156 }),
  c(17, "correction", "At 8:00 the piston area ratio is quoted as 20, but the drawing shows about 15. Small thing.", {
    likes: 33,
    owner: "Good catch, the drawing is simplified. The calculation uses 20.",
    hearted: true,
  }),
  c(17, "reaction", "I was today years old when I learned the little valve is the whole trick", { likes: 267 }),
  c(17, "praise", "Pascal would be proud of this animation.", { likes: 121 }),
  c(17, "question", "Can you do the same for a hydraulic brake line?", {
    likes: 77,
    owner: "On the list.",
    hearted: true,
  }),
  c(17, "criticism", "Great but the voice goes a bit fast in the middle.", { likes: 12 }),
  c(18, "question", "Why does the clutch slip when the engine is cold?", {
    likes: 5,
    owner: "A cold engine idles faster, so the shoes touch the drum sooner. Mostly it is the idle speed.",
  }),
  c(18, "reaction", "go kart memories"),
  c(18, "criticism", "Not enough detail on how to set the engagement speed."),
  c(19, "praise", "The governor and safety gear working together is such clean engineering.", {
    likes: 84,
    hearted: true,
  }),
  c(19, "question", "What if the power goes out while the cabin is moving?", {
    likes: 61,
    owner:
      "The brake is spring applied, so it grips when power is lost. A battery backup often lowers the cabin to a floor.",
    hearted: true,
  }),
  c(19, "timestamp", "12:30 the wedge catching the guide rail", { likes: 27 }),
  c(19, "correction", "Not every elevator has a counterweight. Hydraulic ones in low buildings do not.", {
    likes: 16,
    owner:
      "True, the video is about traction elevators and says so near the start, I should have been clearer in the title.",
  }),
  c(19, "reaction", "I will never be nervous in an elevator again", { likes: 52 }),
  c(20, "reaction", "Perfect timing for rainy season", { likes: 7 }),
  c(20, "question", "How do the wipers know where to stop?", {
    replies: ["A parking switch on the motor, I believe."],
  }),
  c(20, "praise", "Underrated short. Four bar linkage is such a good example."),
  c(21, "praise", "I sew a lot and had no idea what the bobbin hook was actually doing.", { likes: 46, hearted: true }),
  c(21, "question", "Why does my thread keep bunching under the fabric?", {
    likes: 18,
    owner: "Usually the upper thread is not seated in the tension discs. Re-thread with the presser foot up.",
    hearted: true,
  }),
  c(21, "timestamp", "9:44 the loop being caught is magical", { likes: 22 }),
  c(21, "criticism", "A side by side with a serger would have been interesting."),
  c(22, "praise", "Self energizing brakes make so much sense now.", { likes: 14 }),
  c(22, "question", "Why did disc brakes replace drums on most cars then?", {
    likes: 9,
    replies: ["Better heat handling and more consistent feel, mainly."],
  }),
  c(22, "timestamp", "6:15 where the shoe wedges itself", { likes: 5 }),
  c(23, "reaction", "Toast physics, I am into it", { likes: 25 }),
  c(23, "question", "Does the lever stay down because of a magnet or a catch?", {
    owner: "A catch on most simple ones, magnet on some.",
  }),
  c(24, "praise", "The pawls in the freehub are shown so clearly. Subscribed.", { likes: 36 }),
  c(24, "question", "What causes the buzzing when coasting? Mine sounds like a swarm of bees.", {
    likes: 20,
    owner: "That is the pawls ratcheting over the teeth. Thicker grease quiets it.",
    hearted: true,
  }),
  c(24, "timestamp", "4:20 how the pawls engage", { likes: 8 }),
  c(24, "correction", "At 6:40 the grease you recommend can swell some seals, check the manual first.", { likes: 6 }),
  c(25, "question", "Is a bigger air chamber always better for stopping the knock?", { likes: 4 }),
  c(25, "criticism", "The pipe sound effects were more annoying than informative."),
  c(25, "reaction", "My pipes bang every morning and now I understand why"),
  c(26, "reaction", "Wait, it tightens before the crash? That is wild", { likes: 128, hearted: true }),
  c(26, "question", "What fires the pretensioner, a sensor or a mechanical trigger?", {
    likes: 41,
    owner:
      "A sensor tells the car to fire a small gas charge. The belt locking when you pull fast is a separate, mechanical system.",
    hearted: true,
  }),
  c(26, "praise", "Clear, quick and a little scary. Good short."),
  c(26, "correction", "Pretensioners are timed to the crash sensor, not the airbag, those fire separately.", {
    likes: 17,
  }),
  c(27, "praise", "I own a typewriter and never knew the typebar did a little dance on the way. Lovely.", {
    likes: 27,
  }),
  c(27, "question", "How does the carriage know when to ring the bell?", {
    owner: "A small lever trips near the end of the line, a few characters before the margin.",
    hearted: true,
  }),
  c(27, "timestamp", "10:05 the escapement again, pretty different from a watch", { likes: 13 }),
  c(27, "criticism", "Too many cuts between the real machine and the animation."),
  c(28, "praise", "The best lock explanation I have ever seen. I have watched it more times than I will admit.", {
    likes: 233,
    hearted: true,
  }),
  c(28, "question", "Is a lock that opens with a bump key also a pin tumbler?", {
    likes: 87,
    owner:
      "Yes. Bumping and picking both exploit tiny tolerances in a pin tumbler, which is why better locks add extra features.",
    hearted: true,
  }),
  c(28, "timestamp", "7:40 the shear line, 14:22 master key pins", { likes: 119 }),
  c(
    28,
    "correction",
    "Master keys use extra pins between driver and key pins, not extra springs. The label at 13:00 says springs.",
    {
      likes: 44,
      owner: "That label is wrong, thank you. I will fix it in the description.",
      hearted: true,
    },
  ),
  c(28, "reaction", "Locksport is surprisingly relaxing", { likes: 38 }),
  c(28, "criticism", "Good video, but it can be abused. Maybe a short note about legal use."),
  c(28, "question", "Why do keys sometimes get stuck halfway in the cylinder?", {
    likes: 15,
    replies: ["Worn keys or dirt on the pins, usually."],
  }),
  c(29, "reaction", "Everyone should see this before an emergency", { likes: 19 }),
  c(29, "question", "Why do we have to squeeze and sweep, not just spray?", {
    owner: "Sweeping covers the base of the fire. Standing still only hits one spot.",
  }),
  c(30, "praise", "A cam is like a tiny program in metal. Great way to put it.", { likes: 21 }),
  c(30, "timestamp", "5:55 for the pear shaped profile", { likes: 4 }),
  c(30, "criticism", "A little dry compared to your other videos."),
  c(31, "praise", "I rode an escalator today and watched the steps instead of my phone. Thanks.", {
    likes: 62,
    hearted: true,
  }),
  c(31, "question", "How do the two chains stay in sync so the steps do not twist?", {
    likes: 25,
    owner:
      "They are driven by a single shaft and the step axles sit in rollers on both chains, so they cannot drift apart.",
  }),
  c(31, "timestamp", "10:20 the comb plate and why it is there", { likes: 17 }),
  c(31, "reaction", "The machine room footage is amazing"),
  c(31, "correction", "The escalator at the start is not in a train station, that is a shopping centre.", { likes: 3 }),
  c(32, "reaction", "Four seconds for a whole tank, wow", { likes: 8 }),
  c(32, "criticism", "Wish it had shown the flapper wearing out over time."),
  c(33, "praise", "A thousand valves and I want to see every one. Gorgeous video.", { likes: 39, hearted: true }),
  c(33, "question", "How does the organist change the stops without stopping the music?", { likes: 10 }),
  c(33, "timestamp", "14:10 reed pipes up close", { likes: 6 }),
  c(33, "criticism", "The ending felt rushed, you had so much more material."),
  c(34, "praise", "Scroll compressors are so elegant. Thank you for the clear drawing of the orbit.", { likes: 33 }),
  c(34, "question", "Why is a scroll compressor quieter than a piston one?", {
    likes: 14,
    owner: "Fewer pulses. The gas is squeezed continuously, not in strokes.",
    hearted: true,
  }),
  c(34, "timestamp", "6:35 where the pockets shrink", { likes: 7 }),
  c(34, "reaction", "I install these for a living and never had it explained this well."),
  c(35, "reaction", "I click my pen too much now", { likes: 18 }),
  c(35, "praise", "Who knew a pen could be that clever"),
  c(36, "praise", "Synchromesh finally makes sense. Ten out of ten animation.", { likes: 91, hearted: true }),
  c(36, "question", "Why do old cars need double clutching?", {
    likes: 46,
    owner:
      "They had no synchronisers, so the driver matched the gear speeds by hand. The synchroniser does it for you now.",
    hearted: true,
  }),
  c(36, "timestamp", "13:15 how the cone brings the gears to the same speed", { likes: 28 }),
  c(36, "correction", "The first gear ratio quoted is unusually low for a road car, more like a truck.", { likes: 6 }),
  c(36, "criticism", "Reverse gear explanation is missing."),
  c(37, "question", "Is a steam trap used in domestic heating too?", { likes: 3 }),
  c(37, "criticism", "I wanted more about different trap types.", { likes: 2 }),
  c(38, "reaction", "That little spring does so much work", { likes: 12 }),
  c(38, "question", "Does the derailleur have to be perfectly aligned or can it be a bit off?", {
    owner: "A small misalignment shows up as noisy shifting. A bent hanger makes it worse.",
  }),
  c(39, "praise", "Planetary gears finally explained by someone who can slow down and show the motion.", {
    likes: 57,
    hearted: true,
  }),
  c(39, "question", "How do you work out the ratio if the ring is held and the sun is the input?", {
    likes: 21,
    owner:
      "One plus the ring teeth over the sun teeth, with the carrier as output. The video walks through all six cases.",
    hearted: true,
  }),
  c(39, "timestamp", "11:30 the six combinations table", { likes: 24 }),
  c(39, "correction", "At 6:00 the ring gear should have more teeth than shown, the ratio does not add up.", {
    likes: 9,
    owner: "The animation uses a reduced tooth count for clarity. The maths in the video uses the real numbers.",
  }),
  c(39, "reaction", "Automatic transmissions are just wizardry done with geometry"),
  c(17, "reaction", "Showed this to my dad who used to repair jacks. He nodded the whole way through.", {
    likes: 88,
    hearted: true,
  }),
  c(5, "question", "What happens to the differential when one wheel is on ice?", {
    likes: 63,
    owner:
      "The wheel on ice spins freely and the other gets almost no torque. That is exactly what limited slip designs address.",
    hearted: true,
  }),
  c(8, "praise", "The way you explain the stages made me want to study aerospace again.", { likes: 19 }),
  c(14, "praise", "Hands down the calmest narration on the platform. Keep making these.", { likes: 34 }),
  c(28, "reaction", "Sent this to my locksmith friend, he gave it his stamp of approval", { likes: 26 }),
  c(11, "question", "Is a wastegate the same thing as a blow off valve?", {
    likes: 16,
    owner:
      "No. The wastegate bypasses exhaust around the turbine, the blow off valve vents intake pressure. Different sides of the system.",
    hearted: true,
  }),
  c(6, "reaction", "I just bought a cheap watch to take apart. Wish me luck.", { likes: 21 }),
  c(2, "reaction", "I am glad someone made this video before I tried touching mine"),
  c(15, "criticism", "The audio levels jump a bit between the interview clip and the narration."),
  c(36, "reaction", "Thanks, now I understand why my gearbox crunches into second", { likes: 14 }),
  c(21, "reaction", "Showed this to my mum, who has used the same sewing machine for forty years"),
  c(31, "question", "Do escalators ever run backwards on purpose?", {
    likes: 5,
    replies: ["Some are reversible for peak flow."],
  }),
  c(24, "reaction", "I finally know why my bike makes that sound"),
  c(0, "criticism", "A little too much time on the history, I wanted the mechanism sooner."),
  c(19, "praise", "Fantastic. The cutaway of the governor weights is a work of art.", { likes: 33 }),
  c(12, "reaction", "Rotary dial is a mini computer in plastic."),
  c(3, "reaction", "This video saved me a plumber call, thank you", { likes: 36, hearted: true }),
  c(9, "praise", "Surprisingly lovely video about something so simple."),
  c(22, "reaction", "Still prefer drums for parking brakes, they just work"),
  c(30, "reaction", "I never thought about the pear shape that way", { likes: 3 }),
  c(33, "reaction", "I need a pipe organ in my house"),
  c(37, "praise", "Short and exact. Thanks."),
];
