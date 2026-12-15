/* ============================================================
   AI Image Maker — 모델 스키마 설정 데이터
   출처: fal.ai 공식 모델 문서 (2026-12 확인)
   - Nano Banana 3          : google/nano-banana-3 (/edit)
   - GPT Image 2.6 Sunburst : openai/gpt-image-2.6/sunburst/text-to-image | /edit
   - Seedream 5.5           : bytedance/seedream/v5.5/text-to-image | /edit
   - 참고 이미지를 첨부하면 edit, 첨부가 없으면 t2i 엔드포인트를 사용합니다.
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  window.App.SCHEMAS = {

    'gpt-image-2.6-sunburst': {
      name: 'GPT Image 2.6 Sunburst',
      slug: 'openai/gpt-image-2.6/sunburst/text-to-image',
      icon: 'fa-solid fa-robot',
      fal: { t2i: 'openai/gpt-image-2.6/sunburst/text-to-image', edit: 'openai/gpt-image-2.6/sunburst/edit' },
      imageInputKey: 'image_urls',
      fields: [
        {
          key: 'image_size',
          type: 'select',
          label: '이미지 크기',
          description: '출력 크기. auto는 참고 이미지/프롬프트에 맞춰 결정하고, custom은 가로·세로를 직접 입력합니다.',
          default: 'auto',
          options: ['auto', 'square_hd', 'square', 'portrait_4_3', 'portrait_16_9', 'landscape_4_3', 'landscape_16_9', 'custom'],
          optionLabels: {
            auto: 'auto (입력 이미지 기준)',
            square_hd: 'square_hd (1024×1024)',
            square: 'square (512×512)',
            portrait_4_3: 'portrait_4_3 (768×1024)',
            portrait_16_9: 'portrait_16_9 (576×1024)',
            landscape_4_3: 'landscape_4_3 (1024×768)',
            landscape_16_9: 'landscape_16_9 (1024×576)',
            custom: 'custom (가로·세로 직접 입력)'
          }
        },
        {
          key: 'image_width',
          type: 'number',
          label: '가로 (px)',
          description: '이미지 크기가 custom일 때 적용. 16의 배수, 최대 3840px',
          default: 1024,
          min: 16,
          max: 3840
        },
        {
          key: 'image_height',
          type: 'number',
          label: '세로 (px)',
          description: '이미지 크기가 custom일 때 적용. 16의 배수, 최대 3840px',
          default: 1024,
          min: 16,
          max: 3840
        },
        {
          key: 'num_images',
          type: 'number',
          label: '생성 이미지 수',
          description: '한 번의 호출로 생성할 이미지 수 (1~10)',
          default: 1,
          min: 1,
          max: 10
        },
        {
          key: 'quality',
          type: 'select',
          label: '품질',
          description: '렌더링 디테일과 비용을 결정합니다 (높을수록 비용이 크게 늘어납니다)',
          default: 'high',
          options: ['auto', 'low', 'medium', 'high']
        },
        {
          key: 'reasoning_effort',
          type: 'select',
          label: '추론 강도',
          description: '생성 전 계획(추론)량. 높을수록 디테일·지연·토큰 사용량이 늘어납니다.',
          default: 'high',
          options: ['low', 'medium', 'high', 'xhigh', 'max']
        },
        {
          key: 'background',
          type: 'select',
          label: '배경',
          description: '배경을 투명/불투명 처리하거나 자동으로 결정',
          default: 'auto',
          options: ['auto', 'transparent', 'opaque']
        },
        {
          key: 'output_format',
          type: 'select',
          label: '출력 형식',
          description: '출력 이미지의 형식. gif는 애니메이션으로 생성됩니다.',
          default: 'png',
          options: ['png', 'jpeg', 'webp', 'gif']
        },
        {
          key: 'output_compression',
          type: 'number',
          label: '압축률 (%)',
          description: '출력 이미지 압축 수준 (0~100%). jpeg·webp 전용이며 png·gif에서는 자동으로 무시됩니다.',
          default: 90,
          min: 0,
          max: 100
        },
        {
          key: 'frame_count',
          type: 'number',
          label: 'GIF 프레임 수',
          description: 'GIF 출력일 때만 적용됩니다 (2~16)',
          default: 9,
          min: 2,
          max: 16
        },
        {
          key: 'frame_duration_ms',
          type: 'number',
          label: 'GIF 프레임 간격 (ms)',
          description: 'GIF 출력일 때만 적용됩니다 (20~2000ms)',
          default: 200,
          min: 20,
          max: 2000
        },
        {
          key: 'enable_safety_checker',
          type: 'checkbox',
          label: '안전 필터 사용',
          description: '콘텐츠 안전 검사를 사용합니다.',
          default: true
        }
      ]
    },

    'seedream-5.5': {
      name: 'Seedream 5.5',
      slug: 'bytedance/seedream/v5.5/text-to-image',
      icon: 'fa-solid fa-seedling',
      fal: { t2i: 'bytedance/seedream/v5.5/text-to-image', edit: 'bytedance/seedream/v5.5/edit' },
      imageInputKey: 'image_urls',
      fields: [
        {
          key: 'image_size',
          type: 'select',
          label: '이미지 크기',
          description: '기본값은 auto_2K입니다. custom은 가로·세로를 직접 입력합니다(면적 921,600~4,624,220px²).',
          default: 'auto_2K',
          options: ['auto_2K', 'auto_1.5K', 'auto_1K', 'square_hd', 'square', 'portrait_4_3', 'portrait_16_9', 'landscape_4_3', 'landscape_16_9', 'custom'],
          optionLabels: {
            auto_2K: '2K (auto_2K) · 기본',
            'auto_1.5K': '1.5K (auto_1.5K)',
            auto_1K: '1K (auto_1K)',
            custom: 'custom (가로·세로 직접 입력)'
          }
        },
        {
          key: 'image_width',
          type: 'number',
          label: '가로 (px)',
          description: '이미지 크기가 custom일 때 적용. 최대 14,142px',
          default: 1536,
          min: 16,
          max: 14142
        },
        {
          key: 'image_height',
          type: 'number',
          label: '세로 (px)',
          description: '이미지 크기가 custom일 때 적용. 최대 14,142px',
          default: 1536,
          min: 16,
          max: 14142
        },
        {
          key: 'num_images',
          type: 'number',
          label: '생성 이미지 수',
          description: '한 번의 호출로 생성할 이미지 수 (1~6)',
          default: 1,
          min: 1,
          max: 6
        },
        {
          key: 'output_format',
          type: 'select',
          label: '출력 형식',
          description: '출력 이미지의 형식 (jpg 미지원)',
          default: 'png',
          options: ['png', 'jpeg']
        },
        {
          key: 'background',
          type: 'select',
          label: '배경',
          description: '자동 결정·투명·불투명. transparent는 png 출력에서 사용하세요.',
          default: 'auto',
          options: ['auto', 'opaque', 'transparent']
        },
        {
          key: 'watermark',
          type: 'checkbox',
          label: '워터마크',
          description: '제공업체 워터마크를 추가합니다.',
          default: false
        },
        {
          key: 'enable_safety_checker',
          type: 'checkbox',
          label: '안전 필터 사용',
          description: '콘텐츠 안전 검사를 사용합니다.',
          default: true
        }
      ]
    },

    'nano-banana-3': {
      name: 'Nano Banana 3',
      slug: 'google/nano-banana-3',
      icon: 'fa-solid fa-bolt',
      fal: { t2i: 'google/nano-banana-3', edit: 'google/nano-banana-3/edit' },
      imageInputKey: 'image_urls',
      fields: [
        {
          key: 'aspect_ratio',
          type: 'select',
          label: '가로세로 비율',
          description: '생성 이미지의 가로세로 비율. auto는 프롬프트에 맞춰 모델이 결정합니다.',
          default: 'auto',
          options: ['auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16', '4:1', '1:4', '8:1', '1:8']
        },
        {
          key: 'resolution',
          type: 'select',
          label: '해상도',
          description: '픽셀 면적 기준 등급입니다. 높을수록 생성 시간과 비용이 늘어납니다.',
          default: '1K',
          options: ['1K', '2K', '4K', '8K']
        },
        {
          key: 'num_images',
          type: 'number',
          label: '생성 이미지 수',
          description: '한 번의 호출로 생성할 이미지 수 (1~4)',
          default: 1,
          min: 1,
          max: 4
        },
        {
          key: 'output_format',
          type: 'select',
          label: '출력 형식',
          description: '출력 이미지의 형식 (transparent 배경은 png 필요)',
          default: 'png',
          options: ['png', 'jpeg', 'webp']
        },
        {
          key: 'background',
          type: 'select',
          label: '배경',
          description: '자동 결정·투명·불투명. transparent는 png 출력으로 자동 전환됩니다.',
          default: 'auto',
          options: ['auto', 'transparent', 'opaque']
        },
        {
          key: 'safety_tolerance',
          type: 'select',
          label: '안전 필터 수준',
          description: '1이 가장 엄격, 6이 가장 관대합니다 (API 전용).',
          default: '4',
          options: ['1', '2', '3', '4', '5', '6']
        },
        {
          key: 'thinking_level',
          type: 'select',
          label: '추론 수준',
          description: '높을수록 복잡한 구성을 개선하지만 토큰·생성 시간이 늘어납니다.',
          default: 'medium',
          options: ['minimal', 'medium', 'high']
        },
        {
          key: 'system_prompt',
          type: 'text',
          label: '시스템 프롬프트 (선택)',
          description: '모델의 persona·출력 스타일을 조정하는 별도 지시. 비우면 전송하지 않습니다.',
          default: '',
          placeholder: '예: 쇼핑몰 상세페이지용 스튜디오 사진 스타일 유지'
        },
        {
          key: 'seed',
          type: 'number',
          label: '시드 (선택)',
          description: '값을 지정하면 같은 결과를 재현할 수 있습니다(완전 보장은 아님). 비우면 매번 달라집니다.',
          default: ''
        },
        {
          key: 'enable_web_search',
          type: 'checkbox',
          label: 'Google 웹 검색',
          description: '최신 웹 정보를 활용해 이미지를 생성합니다.',
          default: false
        },
        {
          key: 'enable_image_search',
          type: 'checkbox',
          label: 'Google 이미지 검색',
          description: '웹 이미지를 시각적 참고자료로 사용합니다.',
          default: false
        },
        {
          key: 'limit_generations',
          type: 'checkbox',
          label: '1회 생성 제한 (실험적)',
          description: '프롬프트의 이미지 수 지시를 무시하고 라운드당 1장만 생성합니다. 품질에 영향이 있을 수 있습니다.',
          default: true
        },
        {
          key: 'mask_url',
          type: 'text',
          label: '마스크 URL (선택)',
          description: '편집 영역을 지정하는 무손실 이진 PNG (흰색=편집, 검정=보존). 1번 참고 이미지와 같은 크기여야 합니다.',
          default: '',
          placeholder: 'https://... 또는 data:image/png;base64,...'
        }
      ]
    }
  };

  /* ============================================================
     프로바이더별 스키마 조회 (fal.ai / Replicate)
     - fields        : 모델 입력 필드 정의
     - endpoint(edit): 요청할 모델 id (Replicate는 생성·편집 동일 모델)
     - imageInputKey : 참고 이미지 입력 필드명
     ============================================================ */
  window.App.schemaFor = function (modelKey, provider) {
    const model = window.App.SCHEMAS[modelKey];
    if (!model) {
      return { fields: [], endpoint: function () { return ''; }, imageInputKey: '' };
    }

    if (provider === 'replicate') {
      return {
        fields: model.replicateFields || [],
        endpoint: function () { return model.replicate || ''; },
        imageInputKey: model.replicateImageInputKey || 'image_input'
      };
    }

    return {
      fields: model.fields || [],
      endpoint: function (isEdit) { return isEdit ? (model.fal.edit || model.fal.t2i) : model.fal.t2i; },
      imageInputKey: model.imageInputKey || 'image_urls'
    };
  };

  /* ============================================================
     [프롬프트 대량요청] 텍스트 모델 스키마
     - Replicate openai/gpt-5.6-sol 입력 스키마 기준
     - prompt / system_prompt / image_input 은 앱이 자동 구성
     ============================================================ */
  window.App.PROMPT_SCHEMAS = {
    'openai/gpt-5.6-sol': {
      name: 'GPT-5.6 Sol',
      slug: 'openai/gpt-5.6-sol',
      icon: 'fa-solid fa-robot',
      fields: [
        {
          key: 'reasoning_effort',
          type: 'select',
          label: '추론 강도 (reasoning_effort)',
          description: 'none은 빠른 응답, high·xhigh는 더 정교하지만 토큰을 더 사용합니다.',
          default: 'none',
          options: ['none', 'low', 'medium', 'high', 'xhigh']
        },
        {
          key: 'verbosity',
          type: 'select',
          label: '응답 상세도 (verbosity)',
          description: 'low는 간결하게, high는 더 상세하게 응답합니다.',
          default: 'medium',
          options: ['low', 'medium', 'high']
        },
        {
          key: 'max_completion_tokens',
          type: 'number',
          label: '최대 출력 토큰',
          description: '추론 강도를 높이면 토큰을 늘려 빈 응답을 피하세요. (기본 4096)',
          default: 4096,
          min: 256,
          max: 32768
        }
      ]
    }
  };
})();
