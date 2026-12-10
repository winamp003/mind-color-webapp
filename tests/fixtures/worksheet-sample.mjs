import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { worksheetHash } from '../../server/learning-worksheet-core.mjs';

const crc32 = bytes => {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const label = Buffer.from(type),
    out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length);
  label.copy(out, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([label, data])), data.length + 8);
  return out;
};

// Original synthetic teaching diagram: light, a panel, and an electrical load.
// This fixture contains no student photo, generated person or external asset.
export function worksheetDiagram({ metadata = '' } = {}) {
  const width = 360,
    height = 120,
    raw = Buffer.alloc((width * 3 + 1) * height, 255);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const sun = (x - 45) ** 2 + (y - 60) ** 2 < 18 ** 2,
        panel =
          x >= 120 &&
          x <= 210 &&
          y >= 28 &&
          y <= 92 &&
          (x === 120 ||
            x === 210 ||
            y === 28 ||
            y === 92 ||
            [143, 166, 189].includes(x) ||
            [49, 70].includes(y));
      const line =
          (x >= 75 && x <= 112 && Math.abs(y - 60) < 2) ||
          (x >= 218 && x <= 274 && Math.abs(y - 60) < 2),
        load =
          x >= 280 && x <= 330 && y >= 35 && y <= 85 && (x < 283 || x > 327 || y < 38 || y > 82);
      if (sun || panel || line || load) {
        const offset = y * (width * 3 + 1) + 1 + x * 3;
        raw.fill(35, offset, offset + 3);
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    ...(metadata ? [chunk('tEXt', Buffer.from('Comment\0' + metadata))] : []),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
export function signWorksheet(value) {
  const { hash, ...content } = value;
  return { ...content, hash: worksheetHash(content) };
}
export function worksheetSample({ adapted = false, metadata = '' } = {}) {
  const image = worksheetDiagram({ metadata });
  const value = {
    id: 'synthetic-solar-worksheet',
    version: 1,
    title: '태양광 발전의 원리',
    subject: '과학',
    unit: '에너지와 생활',
    fixed: {
      topic: '태양광 발전과 에너지의 전환',
      learningObjectives:
        '태양광 발전의 에너지 전환 과정을 설명하고 관찰 자료를 근거로 장점과 한계를 비교한다.',
      achievementStandards:
        '관찰 자료와 과학적 개념을 연결하여 자신의 주장을 근거와 함께 설명한다.',
      coreContent:
        '태양전지는 빛에너지를 전기에너지로 전환한다. 발전량은 빛의 조건과 설비의 특성 등에 영향을 받는다.',
      requiredTasks:
        '그림 관찰, 자료 비교, 식과 단위 확인, 학교 적용 방안, 근거를 포함한 최종 설명을 모두 수행한다.',
      points: '30',
      achievementLevel: '동일한 핵심 개념과 자료를 사용하여 이유를 포함한 설명을 완성한다.',
    },
    studentAssessment: '각 문항 5점. 자료와 근거를 연결하여 자신의 말로 설명하세요.',
    items: [
      {
        id: 'q1',
        prompt: '그림에서 에너지가 어떻게 바뀌는지 설명하세요.',
        points: 5,
        answerLines: 5,
        blocks: [
          {
            type: 'image',
            mediaType: 'image/png',
            dataBase64: image.toString('base64'),
            sha256: createHash('sha256').update(image).digest('hex'),
            alt: '빛이 태양전지와 전기 기구로 이어지는 가상 수업용 도식',
          },
        ],
        support: adapted
          ? {
              instruction:
                '먼저 그림의 시작과 끝을 살펴본 뒤, 변화 과정을 자신의 말로 적어 보세요.',
            }
          : {},
      },
      {
        id: 'q2',
        prompt:
          '아래 가상 관찰 자료에서 두 측정값의 차이를 비교하고 추가로 확인할 조건을 적으세요.',
        points: 5,
        answerLines: 6,
        blocks: [
          {
            type: 'table',
            headers: ['관찰 조건', '전압 (V)', '전류 (A)'],
            rows: [
              ['빛이 약한 조건', '4.0', '0.20'],
              ['빛이 강한 조건', '8.0', '0.40'],
              ['추가 관찰', '직접 기록', '직접 기록'],
            ],
          },
        ],
        support: {},
      },
      {
        id: 'q3',
        prompt:
          '아래 식과 자료를 사용하여 두 조건의 전력을 비교할 방법과 필요한 측정값을 설명하세요.',
        points: 5,
        answerLines: 6,
        blocks: [
          { type: 'formula', text: 'P = V × I' },
          {
            type: 'paragraph',
            text: '기호의 단위를 먼저 확인하고, 자료의 어느 값을 사용할지 스스로 정리하세요.',
          },
        ],
        support: {},
      },
      {
        id: 'q4',
        prompt: '같은 전력을 사용하는 시간이 달라질 때 사용 에너지를 비교할 계획을 세우세요.',
        points: 5,
        answerLines: 6,
        blocks: [
          { type: 'formula', text: 'E = P × t' },
          {
            type: 'paragraph',
            text: '전력의 단위 W와 시간의 단위 s를 함께 사용할 때 에너지의 단위를 확인하세요. 계산에 사용할 조건은 직접 정리하세요.',
          },
        ],
        support: {},
      },
      {
        id: 'q5',
        prompt:
          '우리 학교 옥상에 태양광 발전 설비를 설치한다면 생길 장점과 한계를 자료에 근거하여 비교하세요.',
        points: 5,
        answerLines: 6,
        blocks: [],
        support: adapted
          ? {
              preparation:
                '조건을 두 가지로 나누어 메모한 뒤, 자료를 활용해 최종 설명을 작성해 보세요.',
            }
          : {},
      },
      {
        id: 'q6',
        prompt:
          '발전 원리와 관찰 자료를 연결하여 학교에 제안할 내용을 설명하세요. 추가로 알아볼 점도 포함하세요.',
        points: 5,
        answerLines: 6,
        blocks: [],
        support: {},
      },
    ],
  };
  return signWorksheet(value);
}
