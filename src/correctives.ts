/**
 * Curated database of common movement faults + corrective drills.
 *
 * Part of Coach K — an AI personal fitness coach.
 * @author Dayan Kijege <dayanhizamaru@gmail.com>
 * @license MIT
 */

export interface CorrectiveDrill {
  name: string;
  protocol: string;
  focus: string;
}

export interface CorrectiveEntry {
  fault: string;
  why_it_matters: string;
  drills: CorrectiveDrill[];
  cues: string[];
  related_lifts: string[];
}

export const CORRECTIVES: Record<string, CorrectiveEntry> = {
  knee_valgus: {
    fault: "Knees caving inward under load (valgus collapse)",
    why_it_matters:
      "Increases medial knee stress, leaks force from hip extension, signals weak hip abductors/external rotators or poor frontal plane control.",
    drills: [
      {
        name: "Copenhagen plank",
        protocol: "3 × 20–40s each side, 2× / week",
        focus: "Adductor eccentric strength"
      },
      {
        name: "Banded squat (light band above knees)",
        protocol:
          "2 × 8 with 'push knees out into band' cue, before working sets",
        focus: "Glute medius / external rotator activation"
      },
      {
        name: "Cossack squat",
        protocol: "3 × 6–8 each side, 3-second eccentric",
        focus: "Frontal plane control and adductor flexibility"
      },
      {
        name: "Side-lying hip abduction",
        protocol: "3 × 15 each side, slow tempo",
        focus: "Glute medius isolation"
      }
    ],
    cues: [
      "Push the knees out",
      "Spread the floor with your feet",
      "Big toe stays glued down"
    ],
    related_lifts: ["squat", "lunge", "deadlift", "step-up", "jump landing"]
  },

  excessive_forward_lean_squat: {
    fault: "Excessive forward torso lean in the squat",
    why_it_matters:
      "Shifts load away from quads onto the lower back. Usually driven by limited ankle dorsiflexion, poor thoracic extension, or weak quads/upper back.",
    drills: [
      {
        name: "Weighted ankle dorsiflexion (knee-to-wall)",
        protocol: "3 × 10 each side, holding plate on knee",
        focus: "Ankle mobility"
      },
      {
        name: "Goblet squat to box",
        protocol: "3 × 6, vertical torso, pause on box",
        focus: "Vertical squat pattern"
      },
      {
        name: "Front squat",
        protocol: "Substitute for back squat 1×/week, 4 × 5",
        focus: "Forces upright torso"
      },
      {
        name: "Foam roller thoracic extension",
        protocol: "10 reps before squatting",
        focus: "T-spine extension"
      }
    ],
    cues: [
      "Chest tall",
      "Elbows down (high-bar) / forward (front squat)",
      "Drive the floor away"
    ],
    related_lifts: ["back squat", "front squat", "overhead squat"]
  },

  insufficient_squat_depth: {
    fault: "Squat depth above parallel (hip crease not breaking knee)",
    why_it_matters:
      "Reduces glute and hamstring contribution, often signals ankle/hip mobility limits or motor control fear.",
    drills: [
      {
        name: "Deep goblet squat hold",
        protocol: "3 × 30s in the bottom, elbows pry knees out",
        focus: "Hip mobility and bottom-position comfort"
      },
      {
        name: "Box squat below parallel",
        protocol: "3 × 5, sit fully on box, pause 1s",
        focus: "Depth confidence and recovery from the hole"
      },
      {
        name: "90/90 hip stretch",
        protocol: "2 × 60s each side daily",
        focus: "Internal/external hip rotation"
      }
    ],
    cues: [
      "Sit between your hips, not behind them",
      "Pull yourself down with the hip flexors"
    ],
    related_lifts: ["back squat", "front squat", "goblet squat"]
  },

  lumbar_flexion_deadlift: {
    fault: "Lower back rounding at deadlift setup or off the floor",
    why_it_matters:
      "Highest disc-injury risk position. Usually weak posterior chain, poor hip hinge pattern, or trying to lift through hip mobility you don't have.",
    drills: [
      {
        name: "Dowel hip hinge",
        protocol: "3 × 10, dowel touching head/T-spine/sacrum",
        focus: "Neutral spine pattern"
      },
      {
        name: "Romanian deadlift (light)",
        protocol: "3 × 8 at 50–60% deadlift weight, paused at mid-shin",
        focus: "Hinge with bracing"
      },
      {
        name: "Trap bar deadlift",
        protocol: "Substitute for conventional 1–2 weeks",
        focus: "Reduced shear, easier to brace"
      },
      {
        name: "Bird dog with weight",
        protocol: "3 × 8 each side",
        focus: "Anti-rotation core engagement"
      }
    ],
    cues: [
      "Spread the chest",
      "Long spine, lats packed",
      "Push the floor away (don't pull)"
    ],
    related_lifts: ["deadlift", "RDL", "bent-over row", "good morning"]
  },

  hyperextended_lockout_deadlift: {
    fault: "Excessive lumbar hyperextension at deadlift lockout",
    why_it_matters:
      "Stresses the lumbar spine and gives no real benefit — lockout is hip extension, not back extension.",
    drills: [
      {
        name: "RKC plank",
        protocol: "3 × 20–30s, glutes max-squeezed, ribs down",
        focus: "Anterior pelvic tilt control"
      },
      {
        name: "Glute bridge with full hip extension",
        protocol: "3 × 12, pause at top",
        focus: "Hip-driven lockout"
      }
    ],
    cues: [
      "Squeeze glutes, ribs down",
      "Tall, not back",
      "Stand to attention, not lean back"
    ],
    related_lifts: ["deadlift", "kettlebell swing", "hip thrust"]
  },

  bench_flared_elbows: {
    fault: "Elbows flared 90° to the torso on bench press",
    why_it_matters:
      "Puts the shoulder in a vulnerable internally-rotated abducted position. Common cause of bench-induced shoulder pain.",
    drills: [
      {
        name: "Tucked dumbbell bench",
        protocol: "3 × 8, elbows at ~45–60° to torso",
        focus: "Groove the tucked position"
      },
      {
        name: "Band pull-aparts",
        protocol: "3 × 15 between bench sets",
        focus: "Rear delt and scap retraction"
      }
    ],
    cues: [
      "Bend the bar / break it apart",
      "Lats packed, elbows toward hips",
      "Tuck like you're rowing"
    ],
    related_lifts: ["bench press", "incline press", "overhead press"]
  },

  bench_lost_arch: {
    fault: "Lost upper-back arch and scap retraction during bench press",
    why_it_matters:
      "Reduces stable platform, exposes shoulder, leaks force. Bench needs an upper-back-led setup.",
    drills: [
      {
        name: "Banded face pulls",
        protocol: "3 × 15 with external rotation, before benching",
        focus: "Scap retractor activation"
      },
      {
        name: "Scap pull-up",
        protocol: "3 × 8, pure scap depression/retraction",
        focus: "Lat-scap connection"
      }
    ],
    cues: [
      "Pinch a pencil between shoulder blades",
      "Pull the bar down to you",
      "Chest up before the unrack"
    ],
    related_lifts: ["bench press", "incline press"]
  },

  overhead_press_lumbar_extension: {
    fault:
      "Lumbar extension to compensate for limited shoulder flexion overhead",
    why_it_matters:
      "Hides poor overhead mobility by stressing the lower back. Risk goes up as load goes up.",
    drills: [
      {
        name: "Wall press handoff",
        protocol: "3 × 8, ribs and glutes locked against wall",
        focus: "Pure shoulder flexion without lumbar comp"
      },
      {
        name: "Dead bug",
        protocol: "3 × 8 each side",
        focus: "Anterior core under shoulder load"
      },
      {
        name: "Thoracic extension on foam roller",
        protocol: "10 reps daily",
        focus: "T-spine mobility"
      }
    ],
    cues: [
      "Ribs down before you press",
      "Squeeze the glutes hard",
      "Press through, not back"
    ],
    related_lifts: ["overhead press", "push press", "snatch"]
  },

  pullup_kipping_loss_of_tension: {
    fault: "Loss of body tension and kipping on strict pull-ups",
    why_it_matters:
      "Kipping is fine for CrossFit volume but masks weakness in strict strength. Reduces lat/upper-back development.",
    drills: [
      {
        name: "Hollow body hold",
        protocol: "3 × 20–40s",
        focus: "Anterior tension"
      },
      {
        name: "Dead hang",
        protocol: "3 × 30–60s",
        focus: "Grip and shoulder stability"
      },
      {
        name: "Scap pull-up",
        protocol: "3 × 10",
        focus: "Initiating from scap depression"
      },
      {
        name: "Eccentric pull-up",
        protocol: "3 × 5, 5-second descent",
        focus: "Strength under tension"
      }
    ],
    cues: [
      "Toes pointed, body straight",
      "Pull your collarbone to the bar",
      "No leg drive"
    ],
    related_lifts: ["pull-up", "chin-up", "muscle-up"]
  },

  row_lumbar_flexion: {
    fault: "Lower back rounding during bent-over rows",
    why_it_matters:
      "Loaded spinal flexion under repeated tension is one of the highest-risk patterns for disc injury.",
    drills: [
      {
        name: "Chest-supported row",
        protocol: "Substitute for bent-over row, 3 × 10",
        focus: "Eliminates spine demand"
      },
      {
        name: "Dowel hip hinge",
        protocol: "3 × 10",
        focus: "Neutral hinge pattern"
      }
    ],
    cues: ["Long spine, tall chest", "Hinge from the hips not the spine"],
    related_lifts: ["bent-over row", "Pendlay row", "dumbbell row"]
  },

  hip_hike_lunge: {
    fault: "Hip hike or trunk shift during lunges/split squats",
    why_it_matters:
      "Signals frontal-plane weakness (glute medius) — same root as knee valgus. Limits unilateral strength carryover.",
    drills: [
      {
        name: "Suitcase carry",
        protocol: "3 × 30m each side, heavy",
        focus: "Anti-lateral-flexion core"
      },
      {
        name: "Bulgarian split squat (light)",
        protocol: "3 × 8 each side, slow eccentric",
        focus: "Single-leg control"
      },
      {
        name: "Side plank with leg lift",
        protocol: "3 × 8 each side",
        focus: "Glute medius isolation"
      }
    ],
    cues: [
      "Hips square",
      "Vertical shin on front leg",
      "Drive through the front heel"
    ],
    related_lifts: ["lunge", "split squat", "step-up", "single-leg deadlift"]
  },

  forward_head_running: {
    fault: "Forward head and shoulder posture while running",
    why_it_matters:
      "Reduces respiratory efficiency, taxes neck/upper traps, and signals poor postural endurance. Common in desk-bound runners.",
    drills: [
      {
        name: "Chin tuck against wall",
        protocol: "3 × 10, hold 5s",
        focus: "Deep neck flexor activation"
      },
      {
        name: "Wall slide / IYT",
        protocol: "3 × 8",
        focus: "Mid-trap and lower-trap activation"
      },
      {
        name: "Pec doorway stretch",
        protocol: "3 × 30s each arm, 2× / day",
        focus: "Pec minor length"
      }
    ],
    cues: [
      "Crown of the head tall",
      "Ears stacked over shoulders",
      "Relax the upper traps"
    ],
    related_lifts: ["running", "rowing", "rucking"]
  },

  early_arm_pull_clean: {
    fault:
      "Early arm pull on the clean or snatch (arms bend before hips finish)",
    why_it_matters:
      "Disconnects the leg drive from the bar. Caps the lift at arm strength instead of full kinetic chain.",
    drills: [
      {
        name: "Clean pull",
        protocol: "3 × 3 at 100–110% clean weight",
        focus: "Triple extension without arm bend"
      },
      {
        name: "Tall clean",
        protocol: "3 × 3, light weight, start from high hang",
        focus: "Timing of pull-under"
      },
      {
        name: "Hang muscle clean",
        protocol: "3 × 5, light",
        focus: "Patient arms"
      }
    ],
    cues: ["Arms are ropes", "Stay over the bar", "Finish with the legs"],
    related_lifts: ["clean", "snatch", "high pull"]
  },

  collapsed_arch_landing: {
    fault: "Arch collapse / pronation on landings or single-leg work",
    why_it_matters:
      "Cascades up the chain — knee valgus, hip drop, low-back load. Often the silent driver of recurring lower-extremity issues.",
    drills: [
      {
        name: "Short foot drill",
        protocol: "3 × 10 each side, barefoot",
        focus: "Intrinsic foot activation"
      },
      {
        name: "Single-leg balance with reach",
        protocol: "3 × 10 each side, slow",
        focus: "Foot/ankle proprioception"
      },
      {
        name: "Tibialis raises",
        protocol: "3 × 15",
        focus: "Anterior tib strength"
      }
    ],
    cues: ["Tripod foot — big toe, pinky toe, heel", "Spread the toes"],
    related_lifts: ["jump landing", "single-leg squat", "running"]
  },

  shrug_at_lockout: {
    fault: "Shoulder shrug to finish a lift (deadlift, row, shrug-style press)",
    why_it_matters:
      "Replaces hip extension or scap retraction with upper-trap dominance. Locks out the lift through smaller muscles.",
    drills: [
      {
        name: "Hip thrust",
        protocol: "3 × 8 with 2s pause at lockout",
        focus: "Glute-driven extension"
      },
      {
        name: "Banded pull-apart at lockout",
        protocol: "3 × 12",
        focus: "Scap retraction without shrug"
      }
    ],
    cues: [
      "Long neck, low traps",
      "Lock out with the glutes, not the shoulders"
    ],
    related_lifts: ["deadlift", "row", "RDL"]
  }
};

export type CorrectiveFaultId = keyof typeof CORRECTIVES;
