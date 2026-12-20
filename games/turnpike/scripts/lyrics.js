// js/lyrics.js — The song drives the journey. Sections unlock by distance.

export const SONG_SECTIONS = [
  {
    at: 0,
    tag: "INTRO",
    toast: "🎵 CRANK THAT TRUCK UP",
    lines: [
      "Yeah, yeah— crank that truck up, let the tires sing,",
      "Got a long road ahead and a tank on E.",
      "Somebody said, “Man, where we gonna eat?”",
      "I said, “Hold up—I know a spot down the street.”",
    ],
  },
  {
    at: 1350,
    tag: "VERSE 1",
    toast: "🎵 ROLLING NORTH WITH THE WINDOWS DOWN",
    lines: [
      "Rolling north with the windows down,",
      "Dust on the dash, small-town sound,",
      "GPS yelling, “Take the next right,”",
      "But my stomach's been talking since half past five.",
    ],
  },
  {
    at: 3150,
    tag: "CHORUS",
    toast: "🎵 BETWEEN HERE AND CLEVELAND",
    lines: [
      "There's a Hardee's by the turnpike,",
      "It's between here and Cleveland,",
      "If you're hungry and you're rolling,",
      "Brother, that's the spot you're seeking.",
    ],
  },
  {
    at: 4950,
    tag: "VERSE 2",
    toast: "🎵 TRUCK FULL OF BUDDIES",
    lines: [
      "We pulled in sideways like we owned the place,",
      "Big ol' menu got me making tough calls,",
      "“Do I want the breakfast or do I want it all?”",
      "Five minutes later, we're still ordering more.",
    ],
  },
  {
    at: 6750,
    tag: "BRIDGE",
    toast: "🎵 HEAD EAST • HEAD WEST",
    lines: [
      "If you're headed east, if you're headed west,",
      "And your stomach starts putting your patience to the test,",
      "When the road gets long and the miles get mean,",
      "Remember that sacred roadside cuisine.",
    ],
  },
  {
    at: 8100,
    tag: "FINAL CHORUS",
    toast: "🎵 HARDEE'S AHEAD — HIT THE BRAKES",
    lines: [
      "There's a Hardee's by the turnpike,",
      "It's between here and Cleveland,",
      "Hit the brakes, grab a biscuit,",
      "Get back on the road believing—",
    ],
  },
  {
    at: 9000,
    tag: "OUTRO",
    toast: "",
    lines: [
      "Some folks got landmarks.",
      "Some folks got signs.",
      "We got a Hardee's",
      "and a whole lotta highway miles.",
    ],
  },
];

export class LyricHUD {
  constructor(destZ) {
    this.destZ = destZ;
    this.sectionIdx = -1;
    this.lineIdx = 0;
    this.lineTimer = 0;
    this.elTag = document.getElementById("lyricTag");
    this.elLine = document.getElementById("lyricLine");
    this.onSection = null; // callback(section)
  }

  reset() {
    this.sectionIdx = -1;
    this.lineIdx = 0;
    this.lineTimer = 0;
  }

  update(dt, truckZ) {
    // Find current section
    let idx = 0;
    for (let i = 0; i < SONG_SECTIONS.length; i++) {
      if (truckZ >= SONG_SECTIONS[i].at) idx = i;
    }
    if (idx !== this.sectionIdx) {
      this.sectionIdx = idx;
      this.lineIdx = 0;
      this.lineTimer = 0;
      const sec = SONG_SECTIONS[idx];
      this.elTag.textContent = sec.tag;
      this.elLine.textContent = sec.lines[0];
      if (this.onSection) this.onSection(sec);
      return;
    }

    // Cycle lines within the section
    this.lineTimer += dt;
    if (this.lineTimer > 4.5) {
      this.lineTimer = 0;
      this.lineIdx = (this.lineIdx + 1) % SONG_SECTIONS[idx].lines.length;
      this.elLine.style.opacity = 0;
      setTimeout(() => {
        this.elLine.textContent = SONG_SECTIONS[this.sectionIdx].lines[this.lineIdx];
        this.elLine.style.opacity = 1;
      }, 350);
    }
  }
}