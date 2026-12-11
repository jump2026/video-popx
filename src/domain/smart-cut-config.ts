import fontCatalog from './smart-cut-fonts.json' with { type: 'json' }
/** 模式、槽位和参数（不含账号资产）。 */
export const SMART_CUT_CONFIG = {
  "subtitleFonts": [...new Set(["Source Han Sans CN", "Noto Sans SC", "Noto Serif SC", "Roboto", "Inter", ...fontCatalog.map(f=>f.family)])],
  "fontCatalog": fontCatalog.map(({family,category,id})=>({family,category,id})),
  "modes": [
    {
      "modeKey": "default",
      "name": "默认模式",
      "description": "自由剪辑：接上视频素材，说说想剪成什么样",
      "materialSlots": [
        {
          "slotKey": "video",
          "nodeTypes": [
            "video"
          ],
          "required": true,
          "min": 1,
          "max": 30
        }
      ],
      "promptRequired": true
    },
    {
      "modeKey": "explainerVideo",
      "name": "讲解视频",
      "description": "给一段声音参考和文稿，自动做成讲解视频",
      "materialSlots": [
        {
          "slotKey": "audio",
          "nodeTypes": [
            "audio"
          ],
          "required": true,
          "min": 1,
          "max": 1
        },
        {
          "slotKey": "text",
          "nodeTypes": [
            "text"
          ],
          "required": false,
          "min": 0,
          "max": 10
        }
      ],
      "promptRequired": true,
      "params": {
        "aspectRatio": "16:9",
        "duration": 60,
        "resolution": "720P"
      }
    },
    {
      "modeKey": "batchAd",
      "name": "批量广告",
      "description": "给产品图和一条参考视频，批量做出同款广告",
      "materialSlots": [
        {
          "slotKey": "productImage",
          "nodeTypes": [
            "image"
          ],
          "required": true,
          "min": 1,
          "max": 10
        },
        {
          "slotKey": "refVideo",
          "nodeTypes": [
            "video"
          ],
          "required": true,
          "min": 1,
          "max": 1
        }
      ],
      "promptRequired": true,
      "params": {
        "aspectRatio": "9:16",
        "duration": 30,
        "resolution": "720P"
      }
    },
    {
      "modeKey": "talkingHeadVideo",
      "name": "口播视频",
      "description": "给口播原素材，自动剪掉停顿和废话，精剪成片",
      "materialSlots": [
        {
          "slotKey": "video",
          "nodeTypes": [
            "video"
          ],
          "required": true,
          "min": 1,
          "max": 30
        },
        {
          "slotKey": "text",
          "nodeTypes": [
            "text"
          ],
          "required": false,
          "min": 0,
          "max": 10
        }
      ],
      "promptRequired": true,
      "params": {
        "aspectRatio": "16:9",
        "duration": 90,
        "resolution": "1080P"
      }
    },
    {
      "modeKey": "smartMixCut",
      "name": "素材混剪",
      "description": "把视频素材剪成跟着节拍走的快剪",
      "materialSlots": [
        {
          "slotKey": "generatedVideo",
          "nodeTypes": [
            "video"
          ],
          "required": true,
          "min": 5,
          "max": 30
        }
      ],
      "promptRequired": true,
      "params": {
        "aspectRatio": "16:9",
        "duration": 20,
        "resolution": "1080P"
      }
    }
  ],
  "params": {
    "aspectRatios": [
      "21:9",
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4"
    ],
    "durationRange": {
      "min": 0,
      "max": 300,
      "default": 30
    },
    "resolutions": [
      "480P",
      "720P",
      "1080P"
    ],
    "defaults": {
      "aspectRatio": "16:9",
      "duration": 30,
      "resolution": "720P"
    }
  }
} as const
