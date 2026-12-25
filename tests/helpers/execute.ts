/** Calls a tool the way the agent loop does, without a model. */
export async function execute(
  tool: { execute?: (input: never, options: never) => unknown } | null,
  input: Record<string, string>,
): Promise<Record<string, unknown>> {
  if (!tool?.execute) throw new Error("No tool");
  const options = { toolCallId: "test", messages: [] };
  return (await tool.execute(input as never, options as never)) as Record<string, unknown>;
}
