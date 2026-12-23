// Deterministic mock for the structured "AI 도움 단계" generation path (levels 2
// and 6). Used only by the DEV memory demo and synthetic tests, and always labelled
// '모의 생성'. It never sees student identity, emotions or the teacher rubric.
// It is not a model and its wording is not evidence of real model quality.
import { convertEndings, requirementSummary } from './learning-assist-rules.mjs';

function soften(prompt, tone = 'polite') {
  const polite = convertEndings(prompt, { tone }).text;
  const ask = tone === 'friendly' ? ' 볼까?' : ' 볼까요?';
  const please = tone === 'friendly' ? ' 줘.' : ' 주세요.';
  // "A하고 B를 쓰시오." becomes two short sentences without changing either task.
  const joined = polite.match(/^(.+?[가-힣])하고\s+(.+)$/);
  if (joined && joined[2].endsWith(ask))
    return joined[1] + '해' + ask + ' ' + joined[2].slice(0, -ask.length) + please;
  return polite;
}

// The mapping's "제출할 결과물" stays short (the outline allows at most 80 characters).
function shortOutput(prompt) {
  let out = '';
  for (const part of requirementSummary(prompt).split(' · ')) {
    const next = out ? out + ' · ' + part : part;
    if (next.length > 80) break;
    out = next;
  }
  return out || '문항 원문 확인';
}

export function mockToneText(prompt, options = {}) {
  const text = soften(prompt, options.tone);
  return options.empathyLine ? '어디서부터 써야 할지 잠깐 고민될 수 있어요. ' + text : text;
}

export function createAssistMockGenerator({ override = null } = {}) {
  return {
    mode: 'mock',
    async generateAssist(input) {
      if (override) {
        const forced = await override(structuredClone(input));
        if (forced) return forced;
      }
      if (input.stage === 'tone')
        return {
          operations: input.operations.map(op => {
            const item = input.items.find(v => v.id === op.itemId);
            return { id: op.id, text: mockToneText(item.prompt, op.options), reviewCode: 'NONE' };
          }),
        };
      const editable = input.items.filter(v => v.target && !v.locked);
      const half = Math.max(1, Math.ceil(input.items.length / 2));
      const activityOf = index => (input.items.length > 1 && index >= half ? 'a2' : 'a1');
      if (input.stage === 'outline') {
        const activities = [{ id: 'a1', title: '방송부의 문의 읽고 자료 정리하기' }];
        if (input.items.length > 1)
          activities.push({ id: 'a2', title: '방송에서 전할 판단 정리하기' });
        return {
          reviewCode: 'NONE',
          outline: {
            title: '학교 방송부에 보낼 ' + input.unit + ' 소식',
            situation:
              '학교 방송부가 다음 방송에서 "' +
              input.unit +
              '" 자료를 소개하려고 문의를 보냈어요. 자료를 읽고 방송부의 질문에 답을 정리해 주세요.',
            activities,
            mapping: input.items.map((item, index) => ({
              itemId: item.id,
              activity: activityOf(index),
              position: index + 1,
              task: editable.includes(item) ? soften(item.prompt) : item.prompt,
              output: shortOutput(item.prompt),
              points: item.points,
            })),
            closing: '정리한 답을 다시 읽고 문항에서 요구한 내용이 모두 들어갔는지 확인해 보세요.',
            practice:
              input.options?.includePractice && input.purpose === 'practice'
                ? { title: '더 해 보기', graded: false }
                : null,
          },
        };
      }
      const outline = input.outline;
      return {
        reviewCode: 'NONE',
        body: {
          intro: outline.situation,
          activities: outline.activities.map(activity => ({
            id: activity.id,
            title: activity.title,
            text:
              activity.id === 'a1'
                ? '방송부의 문의: "이번 방송에서 소개할 자료를 정리하고 있어요. 자료를 보고 아래 질문에 답해 줄 수 있나요?"'
                : '방송부가 청취자에게 정확한 정보를 전하고 싶어 해요. 자료에 근거해 답을 정리해 주세요.',
            steps: outline.mapping
              .filter(row => row.activity === activity.id)
              .sort((a, b) => a.position - b.position)
              .map(row => {
                const item = input.items.find(v => v.id === row.itemId);
                return item.target && !item.locked
                  ? { itemId: row.itemId, text: row.task, useOriginal: false }
                  : { itemId: row.itemId, text: null, useOriginal: true };
              }),
          })),
          closing: outline.closing,
          practice: outline.practice
            ? {
                title: outline.practice.title,
                text: '방송 소개 문장을 한 문장 더 써 보고 싶다면 자유롭게 적어 보세요.',
              }
            : null,
        },
      };
    },
  };
}
