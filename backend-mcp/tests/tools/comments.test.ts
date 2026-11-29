import { describe, it, expect, vi } from 'vitest';
import { registerCommentTools } from '../../src/tools/comments';
import { BackendClient } from '../../src/client';

function makeMockServer(tools: any[]) {
  return {
    tool: (name: string, description: string, schema: any, handler: Function) => {
      tools.push({ name, description, schema, handler });
    },
  } as any;
}

describe('comment tools', () => {
  it('应该注册 bilibili_comment_post 工具', () => {
    const tools: any[] = [];
    registerCommentTools(makeMockServer(tools), {} as BackendClient);
    expect(tools.map(t => t.name)).toEqual(['bilibili_comment_post']);
  });

  it('最小参数仅提交 bvid 和 message 到 POST /api/bilibili/comments', async () => {
    const payload = {
      code: 200,
      data: {
        bvid: 'BV11113zgEgZ',
        aid: 12345,
        rpid: 987654,
        pinned: false,
        already_pinned: false,
        message: '00:26 章节一',
      },
    };
    const mockClient = { post: vi.fn().mockResolvedValue(payload) } as any;
    const tools: any[] = [];
    registerCommentTools(makeMockServer(tools), mockClient);

    const result = await tools[0].handler({
      bvid: 'BV11113zgEgZ',
      message: '00:26 章节一',
    });

    expect(mockClient.post).toHaveBeenCalledWith('/api/bilibili/comments', {
      bvid: 'BV11113zgEgZ',
      message: '00:26 章节一',
    });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual(payload);
  });

  it('完整参数将 account_id 和 pin 原样透传给后端', async () => {
    const mockClient = { post: vi.fn().mockResolvedValue({ code: 200, data: { pinned: true } }) } as any;
    const tools: any[] = [];
    registerCommentTools(makeMockServer(tools), mockClient);

    await tools[0].handler({
      bvid: 'BV11113zgEgZ',
      message: '00:26 目录',
      account_id: '5',
      pin: true,
    });

    expect(mockClient.post).toHaveBeenCalledWith('/api/bilibili/comments', {
      bvid: 'BV11113zgEgZ',
      message: '00:26 目录',
      account_id: '5',
      pin: true,
    });

    await tools[0].handler({
      bvid: 'BV11113zgEgZ',
      message: '00:26 目录',
      pin: false,
    });

    expect(mockClient.post).toHaveBeenLastCalledWith('/api/bilibili/comments', {
      bvid: 'BV11113zgEgZ',
      message: '00:26 目录',
      pin: false,
    });
  });

  it('请求异常时通过 formatErrorResult 返回结构化错误', async () => {
    const mockClient = {
      post: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:5409')),
    } as any;
    const tools: any[] = [];
    registerCommentTools(makeMockServer(tools), mockClient);

    const result = await tools[0].handler({
      bvid: 'BV11113zgEgZ',
      message: '00:26 目录',
    });

    expect(result.isError).toBe(true);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.error).toBe('NETWORK_ERROR');
    expect(parsed.message).toContain('ECONNREFUSED');
  });

  it('后端返回 HTTP 4xx/5xx 业务错误时保留后端 msg 与 details 而不误判为网络错误', async () => {
    const pinFailedErr = Object.assign(new Error('Request failed with status code 500'), {
      response: {
        status: 500,
        data: {
          code: 500,
          msg: '评论已发表但置顶失败: code=12002 评论区已关闭',
          data: { bvid: 'BV11113zgEgZ', aid: 6161, rpid: 246810, pinned: false },
        },
      },
    });
    const mockClient = { post: vi.fn().mockRejectedValue(pinFailedErr) } as any;
    const tools: any[] = [];
    registerCommentTools(makeMockServer(tools), mockClient);

    const result = await tools[0].handler({
      bvid: 'BV11113zgEgZ',
      message: '00:26 目录',
      pin: true,
    });

    expect(result.isError).toBe(true);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.error).toBe('INTERNAL_ERROR');
    expect(parsed.retryable).toBe(false);
    expect(parsed.message).toContain('评论已发表但置顶失败');
    expect(parsed.details).toEqual({
      bvid: 'BV11113zgEgZ',
      aid: 6161,
      rpid: 246810,
      pinned: false,
    });
  });

  it('后端返回账号不存在 404 时透传为 ACCOUNT_NOT_FOUND', async () => {
    const notFoundErr = Object.assign(new Error('Request failed with status code 404'), {
      response: {
        status: 404,
        data: { code: 404, msg: '没有可用的 B 站账号' },
      },
    });
    const mockClient = { post: vi.fn().mockRejectedValue(notFoundErr) } as any;
    const tools: any[] = [];
    registerCommentTools(makeMockServer(tools), mockClient);

    const result = await tools[0].handler({
      bvid: 'BV11113zgEgZ',
      message: '00:26 目录',
      account_id: '999',
    });

    expect(result.isError).toBe(true);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.error).toBe('ACCOUNT_NOT_FOUND');
    expect(parsed.retryable).toBe(false);
    expect(parsed.message).toBe('没有可用的 B 站账号');
  });
});
