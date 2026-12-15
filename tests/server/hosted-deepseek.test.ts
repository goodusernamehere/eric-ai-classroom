import { afterEach, describe, expect, it } from 'vitest';

import { deploymentConfig, setDeploymentConfigForTests } from '@/lib/server/model-config/runtime';

const KEYS = ['OPENMAIC_HOSTED_DEEPSEEK', 'OPENMAIC_CONFIG', 'DEEPSEEK_API_KEY'] as const;

describe('hosted DeepSeek configuration', () => {
  const previous = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

  afterEach(() => {
    for (const key of KEYS) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    setDeploymentConfigForTests(undefined);
  });

  it('loads with no chat model until the key is set, then assigns every DeepSeek slot', () => {
    process.env.OPENMAIC_HOSTED_DEEPSEEK = '1';
    delete process.env.OPENMAIC_CONFIG;
    delete process.env.DEEPSEEK_API_KEY;
    setDeploymentConfigForTests(undefined);

    const pending = deploymentConfig();
    expect(pending.layer?.config.providers).toBeUndefined();
    expect(pending.layer?.config.slots?.image).toBeNull();
    expect(pending.layer?.config.slots?.video).toBeNull();
    expect(pending.layer?.config.allowUserKeys).toBe(false);

    process.env.DEEPSEEK_API_KEY = 'sk-hosted-test';
    const ready = deploymentConfig();
    const providers = ready.layer?.config.providers;
    expect(providers?.deepseek?.preset).toBe('deepseek-token-plan');
    expect(providers?.deepseek?.apiKey).toBe('sk-hosted-test');
    expect(providers?.deepseek?.models).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
    expect(ready.layer?.config.slots).toMatchObject({
      llm: { model: 'deepseek:deepseek-flash', thinking: { mode: 'disabled' } },
      tts: 'deepseek',
      asr: 'deepseek',
      document: 'deepseek',
      webSearch: 'deepseek',
      webFetch: 'deepseek',
      image: null,
      video: null,
    });
    expect(ready.layer?.config.allowUserKeys).toBe(false);
  });
});
