import type { Client } from "@elastic/elasticsearch";
import { describe, expect, it, vi } from "vitest";
import {
  buildHybridRetriever,
  excerpt,
  formatSearchHits,
  normalizeSearchQuery,
  searchKnowledge,
} from "../src/elastic/search.js";

describe("Elasticsearch result formatting", () => {
  it("returns safe, compact source information", () => {
    expect(
      formatSearchHits([
        {
          _score: 2.5,
          _source: {
            title: "Runbook",
            content: "Production   uses PAYMENT_TIMEOUT_MS.",
            source: "knowledge/runbook.md",
            source_type: "markdown",
          },
        },
      ]),
    ).toEqual([
      {
        title: "Runbook",
        excerpt: "Production uses PAYMENT_TIMEOUT_MS.",
        source: "knowledge/runbook.md",
        sourceType: "markdown",
        score: 2.5,
      },
    ]);
    expect(excerpt("a".repeat(100), 20)).toHaveLength(20);
  });

  it("bounds and normalizes large log-derived search queries", () => {
    const query = normalizeSearchQuery(`failure\n${"timeout ".repeat(500)}`, 120);
    expect(query).toHaveLength(120);
    expect(query).not.toContain("\n");
  });

  it("uses Elasticsearch RRF to fuse independent lexical and semantic rankings", () => {
    expect(buildHybridRetriever("checkout timeout", 5)).toEqual({
      rrf: {
        retrievers: [
          {
            standard: {
              query: {
                multi_match: {
                  query: "checkout timeout",
                  fields: ["title^3", "content^2", "source"],
                },
              },
            },
          },
          {
            standard: {
              query: {
                semantic: { field: "semantic", query: "checkout timeout" },
              },
            },
          },
        ],
        rank_window_size: 50,
        rank_constant: 20,
      },
    });
  });

  it("falls back to lexical retrieval when hybrid retrieval is unavailable", async () => {
    const search = vi
      .fn()
      .mockRejectedValueOnce(new Error("RRF unavailable"))
      .mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _score: 1.5,
              _source: {
                title: "Runbook",
                content: "Use PAYMENT_TIMEOUT_MS.",
                source: "knowledge/runbook.md",
                source_type: "markdown",
              },
            },
          ],
        },
      });
    const client = { search } as unknown as Client;

    await expect(
      searchKnowledge(client, "superplane-knowledge", "checkout timeout"),
    ).resolves.toEqual([
      {
        title: "Runbook",
        excerpt: "Use PAYMENT_TIMEOUT_MS.",
        source: "knowledge/runbook.md",
        sourceType: "markdown",
        score: 1.5,
      },
    ]);
    expect(search).toHaveBeenNthCalledWith(1, {
      index: "superplane-knowledge",
      size: 5,
      retriever: buildHybridRetriever("checkout timeout", 5),
    });
    expect(search).toHaveBeenNthCalledWith(2, {
      index: "superplane-knowledge",
      size: 5,
      query: {
        multi_match: {
          query: "checkout timeout",
          fields: ["title^3", "content^2", "source"],
        },
      },
    });
  });
});
