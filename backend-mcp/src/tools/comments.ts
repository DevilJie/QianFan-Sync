import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { BackendClient } from '../client.js';
import { formatErrorResult, translateError } from '../errors.js';

export function registerCommentTools(server: McpServer, client: BackendClient): void {
  server.tool(
    'bilibili_comment_post',
    '在 B 站已过审视频下发表评论（可选自动置顶，适合发布时间戳目录或补充说明）。置顶仅限当前账号本人稿件；若相同内容已置顶则幂等返回不重复发评。',
    {
      bvid: z.string().min(1).describe('B 站视频 BV 号（如 BV11113zgEgZ）'),
      message: z
        .string()
        .min(1)
        .max(1000)
        .describe('评论正文（1–1000 字；形如 00:26 的时间节点会被 B 站自动渲染为可点击跳转链接）'),
      account_id: z.string().optional().describe('B 站账号 ID（可选，省略则自动选用首个 B 站账号）'),
      pin: z.boolean().optional().describe('是否置顶为 UP 主置顶评论（默认 false，仅限本人稿件）'),
    },
    async ({ bvid, message, account_id, pin }) => {
      try {
        const body = {
          bvid,
          message,
          ...(account_id ? { account_id } : {}),
          ...(pin !== undefined ? { pin } : {}),
        };
        const response = await client.post('/api/bilibili/comments', body);
        return { content: [{ type: 'text' as const, text: JSON.stringify(response, null, 2) }] };
      } catch (error: any) {
        const respData = error?.response?.data;
        if (respData && typeof respData === 'object' && typeof respData.code === 'number') {
          const translated = translateError(respData);
          if (respData.data !== undefined) translated.details = respData.data;
          return formatErrorResult(translated);
        }
        return formatErrorResult(translateError(null, error));
      }
    }
  );
}
