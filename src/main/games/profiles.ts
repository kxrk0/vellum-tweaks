import type { GameProfile } from '@shared/types';

/**
 * Tweak buckets — these reference IDs that exist in src/main/tweaks/registry.ts.
 * Profiles compose these into per-game presets. Each profile only references
 * tweaks the game actually benefits from; we don't blanket-apply everything.
 */
const FPS_CORE = [
  'gaming.mouse-accel',
  'gaming.hw-gpu-scheduling',
  'gaming.disable-gamebar',
  'gaming.fullscreen-optimizations',
  'gaming.system-responsiveness',
  'gaming.mmcss-games',
  'gaming.cpu-priority-separation',
  'gaming.disable-power-throttling'
];

const NETWORK_LATENCY = ['network.disable-throttling', 'gaming.tcp-ack-frequency'];

const HEAVY_FPS = [...FPS_CORE, ...NETWORK_LATENCY, 'gaming.timer-resolution'];

const MOBA_LIGHT = [
  'gaming.mouse-accel',
  'gaming.system-responsiveness',
  'gaming.disable-gamebar',
  ...NETWORK_LATENCY
];

export const GAME_PROFILES: GameProfile[] = [
  {
    id: 'valorant',
    name: 'Valorant',
    genre: 'fps',
    icon: '🎯',
    accent: 'ff4655',
    tweakIds: HEAVY_FPS,
    detect: [
      { kind: 'riot-product', productId: 'valorant.live' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64',
          'D:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64'
        ],
        exe: 'VALORANT-Win64-Shipping.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Materyal Kalitesi: Düşük',
          'Doku Kalitesi: Düşük',
          'Detay Kalitesi: Düşük',
          'UI Kalitesi: Düşük',
          'Vinyetleme: Kapalı',
          'VSync: Kapalı',
          'Anti-Aliasing: MSAA 4x (sadece düşmanlarda netlik için)',
          'Anizotropik Filtre: 1x',
          'Geliştirilmiş Görünürlük: Açık'
        ]
      },
      {
        heading: 'Performans',
        items: [
          'NVIDIA Reflex: Açık + Boost (destekleyen GPU varsa)',
          'FPS sınırı: monitör yenileme hızının +20 üstü',
          'Multithreaded Rendering: Açık'
        ]
      },
      {
        heading: 'Mouse',
        items: [
          'DPI: 400-800',
          'Windows pointer precision: KAPALI (Vellum gaming.mouse-accel)',
          'Senss x DPI: ~640-1600 cm/360°'
        ]
      }
    ]
  },
  {
    id: 'cs2',
    name: 'Counter-Strike 2',
    genre: 'fps',
    icon: '💥',
    accent: 'd97706',
    tweakIds: HEAVY_FPS,
    headerUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/730/header.jpg',
    detect: [
      { kind: 'steam-appid', appid: '730' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64',
          'D:\\SteamLibrary\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64'
        ],
        exe: 'cs2.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Boyutsuz Pencere: Açık',
          'Gölgeler: Yüksek (model okunaklılığı için)',
          'Model/Doku detayı: Düşük',
          'Dokular Akışı: Kapalı',
          'AA: 4x MSAA',
          'V-Sync: Kapalı'
        ]
      },
      {
        heading: 'Launch options (Steam)',
        items: [
          '-novid -allow_third_party_software -tickrate 128',
          '-high (process priority)',
          '+fps_max 0 (sınırsız)'
        ]
      },
      {
        heading: 'Mouse',
        items: ['DPI: 400-800', 'Senss: ~30-40 cm/360°', 'Raw input: 1', 'mouse_accel: 0']
      }
    ]
  },
  {
    id: 'apex',
    name: 'Apex Legends',
    genre: 'fps',
    icon: '🪖',
    accent: 'da291c',
    tweakIds: HEAVY_FPS,
    headerUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1172470/header.jpg',
    detect: [
      { kind: 'steam-appid', appid: '1172470' },
      { kind: 'epic-appname', appName: 'Apex Legends' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Apex Legends',
          'C:\\Program Files\\EA Games\\Apex',
          'D:\\Origin Games\\Apex'
        ],
        exe: 'r5apex.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Adaptive Resolution: 0',
          'AA: TSAA',
          'Gölgeler: Düşük',
          'Model detayı: Düşük',
          'Etki detayı: Düşük',
          'Volumetrik aydınlatma: Kapalı'
        ]
      },
      {
        heading: 'Launch options',
        items: ['+fps_max 0', '-novid', '-forcenovsync']
      }
    ]
  },
  {
    id: 'fortnite',
    name: 'Fortnite',
    genre: 'br',
    icon: '🛡️',
    accent: '8b5cf6',
    tweakIds: FPS_CORE,
    detect: [
      { kind: 'epic-appname', appName: 'Fortnite' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64',
          'D:\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64'
        ],
        exe: 'FortniteClient-Win64-Shipping.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Performans modu',
        items: [
          'Render Mode: Performance (rekabetçi için)',
          '3D Resolution: %100',
          'View Distance: Epic (uzun mesafe yapı için)',
          'Diğer her şey: Düşük'
        ]
      }
    ]
  },
  {
    id: 'warzone',
    name: 'Call of Duty: Warzone',
    genre: 'fps',
    icon: '🪂',
    accent: 'f59e0b',
    tweakIds: HEAVY_FPS,
    detect: [
      { kind: 'steam-appid', appid: '1962663' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files\\Call of Duty',
          'C:\\Program Files (x86)\\Battle.net\\Call of Duty',
          'D:\\Call of Duty'
        ],
        exe: 'cod.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Doku Çözünürlüğü: Yüksek',
          'Görüntü mesafesi: Yüksek (görüş için)',
          'Anti-aliasing: SMAA T2X',
          'NVIDIA Reflex Low Latency: Açık + Boost',
          'V-Sync: Kapalı'
        ]
      }
    ]
  },
  {
    id: 'pubg',
    name: 'PUBG: BATTLEGROUNDS',
    genre: 'br',
    icon: '🥘',
    accent: 'fbbf24',
    tweakIds: HEAVY_FPS,
    headerUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/578080/header.jpg',
    detect: [
      { kind: 'steam-appid', appid: '578080' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files (x86)\\Steam\\steamapps\\common\\PUBG\\TslGame\\Binaries\\Win64',
          'D:\\SteamLibrary\\steamapps\\common\\PUBG\\TslGame\\Binaries\\Win64'
        ],
        exe: 'TslGame.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Görüntü Mesafesi: Çok yüksek (kritik)',
          'Doku: Düşük',
          'Efekt: Düşük',
          'Gölgeler: Çok düşük',
          'Yapraklar: Çok düşük',
          'Anti-aliasing: Çok düşük'
        ]
      }
    ]
  },
  {
    id: 'overwatch2',
    name: 'Overwatch 2',
    genre: 'fps',
    icon: '🦾',
    accent: 'fb923c',
    tweakIds: HEAVY_FPS,
    detect: [
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files (x86)\\Overwatch\\_retail_',
          'D:\\Battle.net\\Overwatch\\_retail_'
        ],
        exe: 'Overwatch.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Render Scale: %100',
          'Texture Quality: Low',
          'Effects Detail: Low',
          'Lighting Quality: Low',
          'Shadow Detail: Low veya Medium',
          'NVIDIA Reflex: Enabled + Boost'
        ]
      }
    ]
  },
  {
    id: 'rainbow6',
    name: 'Rainbow Six Siege',
    genre: 'fps',
    icon: '🛡️',
    accent: '6366f1',
    tweakIds: HEAVY_FPS,
    headerUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/359550/header.jpg',
    detect: [
      { kind: 'steam-appid', appid: '359550' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files (x86)\\Ubisoft\\Ubisoft Game Launcher\\games\\Tom Clancy\'s Rainbow Six Siege',
          'D:\\Ubisoft\\Tom Clancy\'s Rainbow Six Siege'
        ],
        exe: 'RainbowSix.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Render Scale: %100',
          'Texture Quality: Yüksek',
          'Texture Filtering: Linear',
          'LOD Quality: Yüksek',
          'Shadows: Düşük',
          'Reflections: Düşük',
          'Lens Effects: Kapalı'
        ]
      }
    ]
  },
  {
    id: 'lol',
    name: 'League of Legends',
    genre: 'moba',
    icon: '⚔️',
    accent: '3b82f6',
    tweakIds: MOBA_LIGHT,
    detect: [
      { kind: 'riot-product', productId: 'league_of_legends.live' },
      {
        kind: 'exe-path',
        paths: ['C:\\Riot Games\\League of Legends', 'D:\\Riot Games\\League of Legends'],
        exe: 'LeagueClient.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Resolution: monitör native',
          'Character Quality: Çok yüksek',
          'Environment Quality: Düşük (rekabetçi)',
          'Effects Quality: Düşük',
          'Shadows: Kapalı',
          'Frame Rate Cap: Sınırsız'
        ]
      }
    ]
  },
  {
    id: 'rocketleague',
    name: 'Rocket League',
    genre: 'sports',
    icon: '🚗',
    accent: '0ea5e9',
    tweakIds: FPS_CORE,
    headerUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/252950/header.jpg',
    detect: [
      { kind: 'epic-appname', appName: 'Rocket League' },
      { kind: 'steam-appid', appid: '252950' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files\\Epic Games\\rocketleague\\Binaries\\Win64',
          'D:\\Epic Games\\rocketleague\\Binaries\\Win64'
        ],
        exe: 'RocketLeague.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'Resolution: native',
          'Anti-aliasing: Kapalı (rekabetçi)',
          'Render quality: High Performance',
          'Render Detail: Performance',
          'V-Sync: Kapalı',
          'High framerate: Açık (sınırsız fps)'
        ]
      }
    ]
  },
  {
    id: 'gta5',
    name: 'GTA V (Online)',
    genre: 'mmo',
    icon: '🎮',
    accent: '14b8a6',
    tweakIds: FPS_CORE,
    headerUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/271590/header.jpg',
    detect: [
      { kind: 'steam-appid', appid: '271590' },
      { kind: 'epic-appname', appName: 'Grand Theft Auto V' },
      {
        kind: 'exe-path',
        paths: [
          'C:\\Program Files\\Rockstar Games\\Grand Theft Auto V',
          'D:\\Rockstar Games\\Grand Theft Auto V',
          'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Grand Theft Auto V'
        ],
        exe: 'GTA5.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Grafikler',
        items: [
          'MSAA: Kapalı (online için)',
          'FXAA: Açık',
          'Texture Quality: Yüksek',
          'Shader Quality: Yüksek',
          'Shadow Quality: Normal',
          'Reflection MSAA: Kapalı',
          'Population Density: %50'
        ]
      }
    ]
  },
  {
    id: 'roblox',
    name: 'Roblox',
    genre: 'other',
    icon: '🧱',
    accent: 'ef4444',
    tweakIds: FPS_CORE,
    detect: [
      {
        kind: 'exe-path',
        paths: [
          'C:\\Users\\%USERNAME%\\AppData\\Local\\Roblox\\Versions',
          'D:\\Roblox\\Versions'
        ],
        exe: 'RobloxPlayerBeta.exe'
      }
    ],
    bestSettings: [
      {
        heading: 'Performans',
        items: [
          'Graphics Mode: Manual',
          'Graphics Quality: 1-4 (rekabetçi)',
          'Frame Rate: Sınırsız (FFlag ile)',
          'Bloom/Effects: Kapalı'
        ]
      }
    ]
  }
];

export function findProfileById(id: string): GameProfile | undefined {
  return GAME_PROFILES.find((p) => p.id === id);
}
