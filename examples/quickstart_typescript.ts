/**
 * Memproof TypeScript Quickstart Example.
 *
 * Run: npx ts-node quickstart_typescript.ts
 */
import { Memproof } from "@kyberon/memproof";

async function main() {
    const mp = new Memproof({ policy: "memproof.yaml" });

    // Create
    const result = await mp.remember(
        "User prefers dark mode",
        { tenantId: "acme", projectId: "chatbot", agentId: "a1" },
        { actorType: "agent", actorId: "a1", source: "example", timestamp: new Date() },
        { tags: ["preference", "ui"] },
    );
    console.log(`Created: ${result.operationId} — status: ${result.status}`);
    console.log(`  Memory ID: ${result.memoryId}`);
    console.log(`  Risk score: ${result.riskScore}`);

    // Search
    const search = await mp.search(
        "dark mode",
        { tenantId: "acme", projectId: "chatbot", agentId: "a1" },
        { actorType: "agent", actorId: "a1", source: "example", timestamp: new Date() },
    );
    console.log(`\nSearch: ${search.totalCount} result(s)`);
    for (const hit of search.hits) {
        console.log(`  [${hit.score.toFixed(2)}] ${hit.memory.content}`);
    }

    // Update
    const update = await mp.update(
        result.memoryId!,
        { actorType: "agent", actorId: "a1", source: "example", timestamp: new Date() },
        { content: "User prefers dark mode with purple accents" },
    );
    console.log(`\nUpdated: ${update.operationId} — status: ${update.status}`);

    // Delete
    const del = await mp.forget(
        result.memoryId!,
        { actorType: "agent", actorId: "a1", source: "example", timestamp: new Date() },
    );
    console.log(`\nDeleted: ${del.operationId} — status: ${del.status}`);
}

main().catch(console.error);
