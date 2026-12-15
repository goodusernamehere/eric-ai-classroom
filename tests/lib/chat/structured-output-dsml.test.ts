import { describe, expect, it } from 'vitest';
import {
  createParserState,
  finalizeParser,
  parseStructuredChunk,
  stripDsmlMarkup,
  type ParseResult,
} from '@/lib/chat/structured-output';

// The markup reported from the classroom (DeepSeek native tool-call format in
// the text stream), wrapped in the function_calls block it arrived in.
const REPORTED_SAMPLE =
  '<|DSML|function_calls> <|DSML|invoke name="action"> <|DSML|parameter name="name" ' +
  'string="true">wb_draw_shape</|DSML|parameter> <|DSML|invoke name="action"> ' +
  '<|DSML|parameter name="name" string="true">wb_draw_shape</|DSML|invoke> </|DSML|function_calls>';

function run(chunks: string[]) {
  const state = createParserState();
  const results: ParseResult[] = chunks.map((chunk) => parseStructuredChunk(chunk, state));
  results.push(finalizeParser(state));
  return {
    text: results.flatMap((result) => result.textChunks).join(''),
    actions: results.flatMap((result) => result.actions),
  };
}

function splitEvery(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += size) {
    chunks.push(text.slice(index, index + size));
  }
  return chunks;
}

describe('DeepSeek DSML tool-call markup in streamed text', () => {
  it('turns the reported sample into actions and shows no markup', () => {
    const { text, actions } = run([`Let me sketch it. ${REPORTED_SAMPLE}`]);
    expect(text.trim()).toBe('Let me sketch it.');
    expect(text).not.toContain('DSML');
    expect(actions.map((action) => action.actionName)).toEqual(['wb_draw_shape', 'wb_draw_shape']);
  });

  it('handles the reported sample split across many stream chunks', () => {
    for (const size of [1, 2, 3, 7, 13]) {
      const { text, actions } = run(splitEvery(`Look here. ${REPORTED_SAMPLE} Done.`, size));
      expect(text).not.toContain('DSML');
      expect(text).not.toContain('<');
      expect(text.replace(/\s+/g, ' ').trim()).toBe('Look here. Done.');
      expect(actions.map((action) => action.actionName)).toEqual([
        'wb_draw_shape',
        'wb_draw_shape',
      ]);
    }
  });

  it('accepts fullwidth bars, typed values and direct invokes of an action name', () => {
    const markup =
      '<｜DSML｜function_calls>\n<｜DSML｜invoke name="wb_draw_shape">\n' +
      '<｜DSML｜parameter name="shape" string="true">circle</｜DSML｜parameter>\n' +
      '<｜DSML｜parameter name="x" string="false">100</｜DSML｜parameter>\n' +
      '<｜DSML｜parameter name="y" string="false">80</｜DSML｜parameter>\n' +
      '</｜DSML｜invoke>\n</｜DSML｜function_calls>';
    const { text, actions } = run(splitEvery(markup, 4));
    expect(text.trim()).toBe('');
    expect(actions).toEqual([
      {
        actionId: expect.any(String),
        actionName: 'wb_draw_shape',
        params: { shape: 'circle', x: 100, y: 80 },
      },
    ]);
  });

  it('keeps JSON array speech and recovers DSML that follows the array', () => {
    const json = JSON.stringify([{ type: 'text', content: 'Here is the curve.' }]);
    const markup =
      '<|DSML|function_calls><|DSML|invoke name="action">' +
      '<|DSML|parameter name="name" string="true">wb_open</|DSML|parameter>' +
      '<|DSML|parameter name="params" string="false">{}</|DSML|parameter>' +
      '</|DSML|invoke></|DSML|function_calls>';
    const { text, actions } = run(splitEvery(json + markup, 5));
    expect(text).toBe('Here is the curve.');
    expect(actions.map((action) => action.actionName)).toEqual(['wb_open']);
  });

  it('closes an unterminated block at end of stream', () => {
    const { text, actions } = run(['<|DSML|invoke name="wb_open"></|DSML|invoke> and that is it']);
    expect(text.trim()).toBe('and that is it');
    expect(actions.map((action) => action.actionName)).toEqual(['wb_open']);
  });

  it('leaves ordinary text with angle brackets alone', () => {
    expect(run(['x < 3 and y <', ' 5']).text).toBe('x < 3 and y < 5');
    expect(stripDsmlMarkup('a <b> tag')).toBe('a <b> tag');
  });

  it('strips markup from unparsed fallback text', () => {
    expect(stripDsmlMarkup(`Sure. ${REPORTED_SAMPLE}`).trim()).toBe('Sure.');
  });
});
