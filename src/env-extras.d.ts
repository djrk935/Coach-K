/**
 * Manual augmentations to the auto-generated env.d.ts.
 *
 * Part of Coach K — an AI personal fitness coach.
 * @author Dayan Kijege <dayanhizamaru@gmail.com>
 * @license MIT
 */

declare namespace Cloudflare {
  interface Env {
    /**
     * Which provider to use for the chat brain. Defaults to "workers-ai"
     * so the agent works on Cloudflare's free tier with zero setup.
     * - "workers-ai" — free, Llama 4 Scout, multimodal + tool calling
     * - "github"     — free with GitHub Models, GPT-4o etc., higher limits with Copilot Pro
     * - "anthropic"  — paid, Claude Opus 4.7, best quality + native web search + prompt caching
     */
    CHAT_PROVIDER?: "workers-ai" | "github" | "anthropic";

    /**
     * GitHub Personal Access Token with `models:read` permission.
     * Required when CHAT_PROVIDER="github". Generate at:
     * https://github.com/settings/tokens?type=beta
     * Set via: npx wrangler secret put GITHUB_TOKEN
     */
    GITHUB_TOKEN?: string;

    /**
     * Anthropic API key. Required when CHAT_PROVIDER="anthropic".
     * Set via: npx wrangler secret put ANTHROPIC_API_KEY
     */
    ANTHROPIC_API_KEY?: string;
  }
}
