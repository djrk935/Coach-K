/**
 * Sport-specific training pillars database.
 *
 * Part of Coach K — an AI personal fitness coach.
 * @author Dayan Kijege <dayanhizamaru@gmail.com>
 * @license MIT
 */

export interface TrainingPillar {
  name: string; // "Vertical jump", "Lateral quickness", etc.
  why_it_matters: string;
  key_drills: Array<{
    name: string;
    protocol: string;
    notes?: string;
  }>;
  benchmark?: string; // testable metric
  progression?: string; // typical progression timeline
}

export interface SportProgram {
  sport: string;
  description: string;
  pillars: TrainingPillar[];
  weekly_template: string;
  red_flags: string[]; // common training mistakes for this sport
}

export const SPORT_PROGRAMS: Record<string, SportProgram> = {
  basketball: {
    sport: "basketball",
    description:
      "Basketball demands explosive lower-body power, lateral quickness, repeat-sprint conditioning, and finishing strength. Training prioritizes vertical jump development, frontal-plane control, and 4-quarter game stamina.",
    pillars: [
      {
        name: "Vertical jump",
        why_it_matters:
          "Drives every rebound, finish, and block. The single most defining athletic quality in basketball.",
        key_drills: [
          {
            name: "Trap bar deadlift",
            protocol: "5 × 3 at 80–90% 1RM, 3 min rest, 1×/week",
            notes:
              "Strongest single transfer to vertical jump per NSCA literature."
          },
          {
            name: "Depth jump",
            protocol: "4 × 3 from 18–24 inch box, full rest, 1×/week",
            notes: "Reactive strength. Only after 1.5x bodyweight squat."
          },
          {
            name: "Hex bar jump",
            protocol: "5 × 3 at 30–40% 1RM, 2 min rest",
            notes: "Velocity-biased jump strength."
          },
          {
            name: "Single-leg box jumps",
            protocol: "3 × 5 each leg, 24-inch box",
            notes: "Sport-specific — most jumps in game are single-leg."
          }
        ],
        benchmark: "Vertical jump (cm). Track monthly.",
        progression:
          "Strength foundation (8 weeks) → power (6 weeks) → reactive/plyometric (6 weeks)."
      },
      {
        name: "First-step quickness",
        why_it_matters:
          "Determines whether you can blow by your defender or stay attached to yours.",
        key_drills: [
          {
            name: "Resisted sprint starts",
            protocol: "6 × 10m sprints with band/sled, full rest",
            notes: "Train horizontal force production."
          },
          {
            name: "Falling start sprint",
            protocol: "6 × 10m, fall forward then sprint",
            notes: "Forces true acceleration mechanics."
          },
          {
            name: "Heavy split squat",
            protocol: "4 × 6 each leg, 3-second eccentric",
            notes: "Single-leg strength → first-step explosiveness."
          }
        ],
        benchmark: "10-yard / 10-meter sprint time."
      },
      {
        name: "Lateral movement",
        why_it_matters:
          "Defense and ball-handling. Frontal plane is where basketball lives.",
        key_drills: [
          {
            name: "Lateral bound",
            protocol: "3 × 5 each side, stick the landing 3s",
            notes: "Eccentric control on stops/cuts."
          },
          {
            name: "Cossack squat",
            protocol: "3 × 6 each side",
            notes: "Frontal plane mobility + strength."
          },
          {
            name: "Pro-agility (5-10-5)",
            protocol: "5 × full effort, 90s rest",
            notes: "Direct game transfer."
          }
        ],
        benchmark: "5-10-5 pro-agility time."
      },
      {
        name: "Conditioning (game stamina)",
        why_it_matters:
          "4 quarters × 12 minutes at high intensity. Most rec players gas out by Q3.",
        key_drills: [
          {
            name: "Suicides (full court)",
            protocol: "10 reps with 30s rest between",
            notes: "Builds repeat-sprint capacity."
          },
          {
            name: "300-yard shuttle",
            protocol: "3 × under 60s, 3 min rest",
            notes: "Glycolytic capacity test + builder."
          },
          {
            name: "Tempo runs",
            protocol: "6 × 200m at 70% effort, 1 min rest",
            notes: "Aerobic base for recovery between sprints."
          }
        ],
        benchmark: "5 × 17s baseline-to-baseline shuttle, sub-65s total."
      },
      {
        name: "Ankle & landing mechanics",
        why_it_matters:
          "Ankle sprains are the #1 basketball injury. Bad landing mechanics cascade into knee and ACL risk.",
        key_drills: [
          {
            name: "Single-leg RDL",
            protocol: "3 × 8 each leg",
            notes: "Posterior chain + balance."
          },
          {
            name: "Tibialis raises",
            protocol: "3 × 15",
            notes: "Anterior tib strength prevents shin splints."
          },
          {
            name: "Drop landing practice",
            protocol: "3 × 5 from 12-inch box, stick 3s",
            notes: "Neuromuscular landing pattern."
          },
          {
            name: "Calf raises (single-leg)",
            protocol: "3 × 12 each side, slow eccentric",
            notes: "Achilles capacity."
          }
        ]
      },
      {
        name: "Core stability",
        why_it_matters:
          "Force transfer through the trunk on every jump, sprint, finish through contact.",
        key_drills: [
          {
            name: "Pallof press",
            protocol: "3 × 10 each side",
            notes: "Anti-rotation."
          },
          {
            name: "Suitcase carry",
            protocol: "3 × 30m each side, heavy",
            notes: "Anti-lateral-flexion."
          },
          {
            name: "Dead bug",
            protocol: "3 × 10",
            notes: "Anterior core."
          }
        ]
      }
    ],
    weekly_template:
      "Mon: Lower (strength + vertical) | Tue: Skill + conditioning | Wed: Upper + core | Thu: Skill + lateral/agility | Fri: Lower (power/plyo) | Sat: Game/scrimmage | Sun: Recovery + mobility",
    red_flags: [
      "Doing only basketball with no strength training (caps athletic ceiling)",
      "Heavy plyos before strength foundation (1.5x bodyweight squat)",
      "Ignoring landing mechanics — leads to ACL/ankle injuries",
      "No conditioning beyond pickup games (poor 4-quarter stamina)"
    ]
  },

  soccer: {
    sport: "soccer",
    description:
      "90 minutes of intermittent high-intensity running, 8–12 km of distance, ~150 high-intensity actions. Demands aerobic base + repeat sprint ability + change-of-direction strength.",
    pillars: [
      {
        name: "Aerobic capacity",
        why_it_matters:
          "Underpins recovery between sprints. Higher VO2max = faster recovery between high-intensity actions.",
        key_drills: [
          {
            name: "30-30 intervals",
            protocol: "12 × 30s hard / 30s easy",
            notes: "Match VO2max."
          },
          {
            name: "Tempo continuous run",
            protocol: "30–45 min at conversational pace, 1×/week"
          }
        ],
        benchmark: "Yo-Yo IR1 test, or 1.5 mile time."
      },
      {
        name: "Repeat sprint ability",
        why_it_matters:
          "Game-defining. Can you sprint hard in minute 88 like you did in minute 8?",
        key_drills: [
          {
            name: "RSA: 6 × 40m sprints, 20s rest",
            protocol: "3 sets, 3 min between sets"
          },
          {
            name: "Hill sprints",
            protocol: "10 × 30m up a 5–8% hill, walk down rest"
          }
        ]
      },
      {
        name: "Change of direction & deceleration",
        why_it_matters:
          "Most ACL injuries happen on cuts and decelerations. Eccentric strength is protective.",
        key_drills: [
          {
            name: "Nordic hamstring curl",
            protocol: "3 × 5 with slow eccentric, 2×/week",
            notes: "Drops hamstring injury risk by ~50% per RCT data."
          },
          {
            name: "Reverse lunges with pause",
            protocol: "3 × 6 each leg, 3s pause at bottom"
          },
          {
            name: "Lateral bound to stick",
            protocol: "3 × 5 each side"
          }
        ]
      },
      {
        name: "Posterior chain strength",
        why_it_matters: "Sprint speed is hamstring/glute dominated.",
        key_drills: [
          {
            name: "Romanian deadlift",
            protocol: "4 × 6 at 75–80% 1RM"
          },
          {
            name: "Hip thrust",
            protocol: "3 × 8 heavy"
          }
        ]
      }
    ],
    weekly_template:
      "Mon: Strength (lower) | Tue: Skill + RSA | Wed: Strength (upper) + tempo | Thu: Skill + technical | Fri: Strength (power) | Sat: Match | Sun: Recovery",
    red_flags: [
      "Static stretching before games (reduces power output)",
      "Skipping eccentric work (Nordic curls etc.) — hamstring injuries dominate the sport",
      "Long slow distance only — no high-intensity work for VO2max"
    ]
  },

  running: {
    sport: "running",
    description:
      "Endurance running rewards aerobic efficiency, running economy, and tissue resilience. Most amateur runners get hurt by adding mileage too fast and skipping strength.",
    pillars: [
      {
        name: "Aerobic base",
        why_it_matters:
          "80% of training should be easy. Builds mitochondrial density, capillary network, fat oxidation.",
        key_drills: [
          {
            name: "Easy long run",
            protocol:
              "30–90 min at conversational pace (zone 2). Once weekly. Increase by 10%/week max.",
            notes: "If you can't talk in full sentences, you're going too hard."
          }
        ]
      },
      {
        name: "Running economy & speed",
        why_it_matters:
          "Lower energy cost per mile = faster races at same effort.",
        key_drills: [
          {
            name: "Strides",
            protocol:
              "6–8 × 100m at near-max pace, full rest. Twice weekly after easy runs."
          },
          {
            name: "VO2max intervals",
            protocol: "5 × 3 min at 5k pace with 2 min jog rest. Once weekly."
          },
          {
            name: "Tempo runs",
            protocol: "20 min at half-marathon pace. Once weekly."
          }
        ]
      },
      {
        name: "Strength training",
        why_it_matters:
          "Heavy lifting improves running economy by 4–6% (Beattie meta-analysis). Most runners skip it and get injured more.",
        key_drills: [
          {
            name: "Squat",
            protocol: "3 × 5 at 80% 1RM, 2×/week"
          },
          {
            name: "Single-leg RDL",
            protocol: "3 × 8 each leg, slow eccentric"
          },
          {
            name: "Calf raises",
            protocol:
              "3 × 12 single-leg, slow eccentric — Achilles/calf resilience"
          }
        ]
      }
    ],
    weekly_template:
      "Mon: Easy run + strides | Tue: Strength (lower) | Wed: Intervals (VO2max or threshold) | Thu: Easy + strength (upper/core) | Fri: Easy or rest | Sat: Long run | Sun: Recovery",
    red_flags: [
      "Adding mileage faster than 10%/week (#1 cause of running injury)",
      "Skipping strength training (loses 4–6% economy gain, raises injury risk)",
      "Running every workout at the same medium-hard pace (no aerobic adaptation)",
      "Ignoring sleep and food during high-volume blocks (overtraining syndrome)"
    ]
  },

  powerlifting: {
    sport: "powerlifting",
    description:
      "Maximize the squat, bench, and deadlift 1-rep max. Competitions test the heaviest single attempt at each. Programming is built around progressive overload, periodization, and recovery management.",
    pillars: [
      {
        name: "Squat strength",
        why_it_matters: "First lift in competition. Often the most technical.",
        key_drills: [
          {
            name: "Heavy squat",
            protocol:
              "Top set 3–5 reps at RPE 8–9, then back-off sets at 80–85%",
            notes: "Frequency 1–3×/week depending on volume tolerance."
          },
          {
            name: "Pause squat",
            protocol: "3-second pause at bottom, 4 × 4 at 70%",
            notes: "Builds bottom-position strength."
          }
        ],
        benchmark: "Squat 1RM (kg)."
      },
      {
        name: "Bench strength",
        key_drills: [
          {
            name: "Heavy bench",
            protocol: "Top set 3–5 reps at RPE 8–9 + back-off at 80%"
          },
          {
            name: "Tempo bench",
            protocol: "3-1-X-1 tempo, 4 × 5 at 65%"
          },
          {
            name: "Close-grip bench",
            protocol: "3 × 6 — tricep / lockout strength"
          }
        ],
        benchmark: "Bench 1RM (kg).",
        why_it_matters:
          "Often the hardest lift to progress. Tricep + lat strength critical."
      },
      {
        name: "Deadlift strength",
        why_it_matters:
          "Most fatiguing lift. Programmed less frequently than squat/bench (1× / 7–10 days for most).",
        key_drills: [
          {
            name: "Heavy deadlift",
            protocol: "Top single or triple at RPE 8–9, every 7–10 days"
          },
          {
            name: "Deficit deadlift",
            protocol: "1–2 inch deficit, 4 × 4 at 70% — off-the-floor speed"
          },
          {
            name: "Romanian deadlift",
            protocol: "3 × 6 at 70% deadlift weight"
          }
        ],
        benchmark: "Deadlift 1RM (kg)."
      },
      {
        name: "Recovery management",
        why_it_matters:
          "Strength sport demands managed fatigue. Deloads every 4–6 weeks.",
        key_drills: [
          {
            name: "Deload week",
            protocol: "Drop volume by 50%, intensity by 10%, every 4–6 weeks"
          }
        ]
      }
    ],
    weekly_template:
      "Mon: Squat (heavy) + bench (light) | Tue: Deadlift accessories | Wed: Bench (heavy) + squat (light) | Thu: Off | Fri: Squat (light) + deadlift (heavy or moderate) | Sat: Bench (volume) | Sun: Off",
    red_flags: [
      "Maxing out every week — central nervous system burnout",
      "Skipping deload weeks (4–6 week cadence is non-negotiable past intermediate)",
      "Eating in a deficit during a peaking phase (kills strength gains)"
    ]
  }
};

export type SportKey = keyof typeof SPORT_PROGRAMS;

export function listSports(): string[] {
  return Object.keys(SPORT_PROGRAMS);
}
