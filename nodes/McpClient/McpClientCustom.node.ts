import {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeConnectionType,
	NodeOperationError,
} from 'n8n-workflow';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { RequestOptions } from '@modelcontextprotocol/sdk/shared/protocol';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

// Add Node.js process type declaration
declare const process: {
	env: Record<string, string | undefined>;
};

export class McpClient implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'MCP Client (Bearer Auth)', // Updated display name
		name: 'mcpClientBearer', // Changed name slightly to avoid conflicts if original exists
		icon: 'file:mcpClient.svg', // Keep the same icon or use a new one
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Use MCP client with Bearer Token Authentication', // Updated description
		defaults: {
			name: 'MCP Client (Bearer)', // Updated default name
		},
		// @ts-ignore - node-class-description-outputs-wrong
		inputs: [{ type: NodeConnectionType.Main }],
		// @ts-ignore - node-class-description-outputs-wrong
		outputs: [{ type: NodeConnectionType.Main }],
		usableAsTool: true,
		// REMOVED: credentials section is removed as requested
		// credentials: [ ... ],
		properties: [
			// --- NEW: Bearer Token Input ---
			{
				displayName: 'Bearer Token',
				name: 'bearerToken',
				type: 'string',
				typeOptions: {
					password: true, // Mask the token input
				},
				required: true, // Make it mandatory for SSE, potentially optional for CMD depending on the tool
				default: '',
				description: 'Your API Bearer token for authentication (used primarily for SSE)',
			},
			// --- Connection Type remains the same ---
			{
				displayName: 'Connection Type',
				name: 'connectionType',
				type: 'options',
				options: [
					{
						name: 'Command Line (STDIO)',
						value: 'cmd',
					},
					{
						name: 'Server-Sent Events (SSE)',
						value: 'sse',
					},
				],
				default: 'cmd',
				description: 'Choose the transport type to connect to MCP server',
			},
			// --- NEW: Parameters previously in Credentials ---
			// Parameters for SSE connection
			{
				displayName: 'SSE URL',
				name: 'sseUrl',
				type: 'string',
				required: true,
				default: '',
				displayOptions: {
					show: {
						connectionType: ['sse'],
					},
				},
				description: 'The full URL for the Server-Sent Events endpoint',
				placeholder: 'https://example.com/mcp-sse',
			},
			{
				displayName: 'SSE Timeout (ms)',
				name: 'sseTimeout',
				type: 'number',
				typeOptions: {
					minValue: 1000,
				},
				required: false,
				default: 60000, // Default to 60 seconds
				displayOptions: {
					show: {
						connectionType: ['sse'],
					},
				},
				description: 'Timeout in milliseconds for SSE requests',
			},
			{
				displayName: 'SSE Messages POST Endpoint (Optional)',
				name: 'sseMessagesPostEndpoint',
				type: 'string',
				required: false,
				default: '',
				displayOptions: {
					show: {
						connectionType: ['sse'],
					},
				},
				description:
					'Optional separate URL endpoint for posting messages (if different from SSE URL)',
				placeholder: 'https://example.com/mcp-post',
			},
			{
				displayName: 'SSE Additional Headers (JSON)',
				name: 'sseAdditionalHeaders',
				type: 'json',
				required: false,
				default: '{}',
				displayOptions: {
					show: {
						connectionType: ['sse'],
					},
				},
				description:
					'Additional headers to send with SSE requests (JSON format, e.g., {"X-Custom-Header": "value"})',
			},
			// Parameters for CMD connection
			{
				displayName: 'Command',
				name: 'cmdCommand',
				type: 'string',
				required: true,
				default: '',
				displayOptions: {
					show: {
						connectionType: ['cmd'],
					},
				},
				description: 'The command to execute for the MCP server process',
				placeholder: '/path/to/mcp/server or mcp-server-command',
			},
			{
				displayName: 'Arguments (Space Separated)',
				name: 'cmdArgs',
				type: 'string',
				required: false,
				default: '',
				displayOptions: {
					show: {
						connectionType: ['cmd'],
					},
				},
				description: 'Arguments to pass to the command (separated by spaces)',
				placeholder: '--verbose --port 8080',
			},
			{
				displayName: 'Environment Variables (key=value pairs, one per line)',
				name: 'cmdEnvironmentVariables',
				type: 'string',
				typeOptions: {
					rows: 4,
				},
				required: false,
				default: '',
				displayOptions: {
					show: {
						connectionType: ['cmd'],
					},
				},
				description:
					'Additional environment variables for the command process (e.g., MY_VAR=123)',
			},
			// --- Operations remain the same ---
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Execute Tool',
						value: 'executeTool',
						description: 'Execute a specific tool',
						action: 'Execute a tool',
					},
					{
						name: 'Get Prompt',
						value: 'getPrompt',
						description: 'Get a specific prompt template',
						action: 'Get a prompt template',
					},
					{
						name: 'List Prompts',
						value: 'listPrompts',
						description: 'Get available prompts',
						action: 'List available prompts',
					},
					{
						name: 'List Resource Templates',
						value: 'listResourceTemplates',
						description: 'Get a list of available resource templates',
						action: 'List available resource templates',
					},
					{
						name: 'List Resources',
						value: 'listResources',
						description: 'Get a list of available resources',
						action: 'List available resources',
					},
					{
						name: 'List Tools',
						value: 'listTools',
						description: 'Get available tools',
						action: 'List available tools',
					},
					{
						name: 'Read Resource',
						value: 'readResource',
						description: 'Read a specific resource by URI',
						action: 'Read a resource',
					},
				],
				default: 'listTools',
				required: true,
			},
			// --- Operation-specific parameters remain the same ---
			{
				displayName: 'Resource URI',
				name: 'resourceUri',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						operation: ['readResource'],
					},
				},
				default: '',
				description: 'URI of the resource to read',
			},
			{
				displayName: 'Tool Name',
				name: 'toolName',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						operation: ['executeTool'],
					},
				},
				default: '',
				description: 'Name of the tool to execute',
			},
			{
				displayName: 'Tool Parameters',
				name: 'toolParameters',
				type: 'json',
				required: true,
				displayOptions: {
					show: {
						operation: ['executeTool'],
					},
				},
				default: '{}',
				description: 'Parameters to pass to the tool in JSON format',
			},
			{
				displayName: 'Prompt Name',
				name: 'promptName',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						operation: ['getPrompt'],
					},
				},
				default: '',
				description: 'Name of the prompt template to get',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const returnData: INodeExecutionData[] = [];
		const operation = this.getNodeParameter('operation', 0) as string;
		let transport: Transport | undefined;

		// Get the Bearer Token from the node parameters
		const bearerToken = this.getNodeParameter('bearerToken', 0) as string;

		let connectionType = 'cmd';
		try {
			connectionType = this.getNodeParameter('connectionType', 0) as string;
		} catch (error) {
			this.logger.debug('ConnectionType parameter not found, using default "cmd" transport');
		}

		// Default timeout - will be overridden by SSE specific timeout if applicable
		let timeout = 600000; // Default for CMD (or fallback)

		try {
			if (connectionType === 'sse') {
				// --- SSE Connection Logic ---

				// Get SSE parameters from node properties
				const sseUrl = this.getNodeParameter('sseUrl', 0) as string;
				const messagesPostEndpoint = this.getNodeParameter(
					'sseMessagesPostEndpoint',
					0,
					'',
				) as string; // Optional
				timeout = this.getNodeParameter('sseTimeout', 0, 60000) as number; // Use default if not set
				const additionalHeadersRaw = this.getNodeParameter('sseAdditionalHeaders', 0, '{}') as string;

				// Validate required SSE parameters
				if (!sseUrl) {
					throw new NodeOperationError(this.getNode(), 'SSE URL parameter is required.');
				}
				// Bearer token is essential for SSE
				if (!bearerToken) {
					throw new NodeOperationError(
						this.getNode(),
						'Bearer Token is required for SSE connection type.',
					);
				}

				// Dynamically import the SSE client to avoid TypeScript errors if SDK not fully ESM compatible with n8n's build
				const { SSEClientTransport } = await import('@modelcontextprotocol/sdk/client/sse.js');

				// Parse additional headers JSON
				let additionalHeaders: Record<string, string> = {};
				try {
					additionalHeaders = JSON.parse(additionalHeadersRaw || '{}');
					if (typeof additionalHeaders !== 'object' || Array.isArray(additionalHeaders)) {
						throw new Error('Additional Headers must be a JSON object.');
					}
				} catch (e) {
					throw new NodeOperationError(
						this.getNode(),
						`Invalid JSON in Additional Headers: ${(e as Error).message}`,
					);
				}

				// Prepare headers, including the Bearer token and additional headers
				const headers: Record<string, string> = {
					...additionalHeaders, // Add additional headers first
					Authorization: `Bearer ${bearerToken}`, // Add/overwrite Authorization header
				};

				// Create SSE transport
				transport = new SSEClientTransport(
					// @ts-ignore - SDK might expect URL object
					new URL(sseUrl),
					{
						// @ts-ignore
						eventSourceInit: { headers },
						// @ts-ignore
						requestInit: {
							headers,
							...(messagesPostEndpoint
								? {
									// @ts-ignore
									endpoint: new URL(messagesPostEndpoint),
								}
								: {}),
						},
					},
				);

				this.logger.debug(`Created SSE transport for MCP client URL: ${sseUrl}`);
				if (messagesPostEndpoint) {
					this.logger.debug(`Using custom POST endpoint: ${messagesPostEndpoint}`);
				}
				this.logger.debug(`Using headers: ${JSON.stringify(headers)}`); // Be careful logging tokens in production
			} else {
				// --- CMD Connection Logic ---

				// Get CMD parameters from node properties
				const cmdCommand = this.getNodeParameter('cmdCommand', 0) as string;
				const cmdArgsRaw = this.getNodeParameter('cmdArgs', 0, '') as string;
				const cmdEnvVarsRaw = this.getNodeParameter(
					'cmdEnvironmentVariables',
					0,
					'',
				) as string;

				// Validate required CMD parameters
				if (!cmdCommand) {
					throw new NodeOperationError(this.getNode(), 'Command parameter is required.');
				}

				// Build environment variables object for MCP servers
				const env: Record<string, string> = {
					// Preserve the PATH environment variable to ensure commands can be found
					PATH: process.env.PATH || '',
					// --- NEW: Optionally pass Bearer Token as env var if the command expects it ---
					// You might need a specific env var name like MCP_TOKEN or AUTHORIZATION_BEARER_TOKEN
					// Uncomment and adjust the line below if your command reads the token from env
					// MCP_AUTH_TOKEN: bearerToken,
				};

				this.logger.debug(`Original PATH: ${process.env.PATH}`);

				// Parse user-defined environment variables (from node property)
				if (cmdEnvVarsRaw) {
					const envPairs = cmdEnvVarsRaw.split(/[\r\n]+/); // Split by newline
					for (const pair of envPairs) {
						const trimmedPair = pair.trim();
						if (trimmedPair) {
							const equalsIndex = trimmedPair.indexOf('=');
							if (equalsIndex > 0) {
								const name = trimmedPair.substring(0, equalsIndex).trim();
								const value = trimmedPair.substring(equalsIndex + 1).trim();
								if (name && value !== undefined && !env[name]) { // Avoid overwriting PATH or existing vars like MCP_ ones
									env[name] = value;
								}
							}
						}
					}
				}

				// Process MCP-related environment variables from Node.js environment
				// This allows Docker/system environment variables to override credentials/node settings
				for (const key in process.env) {
					// Only pass through MCP-related environment variables
					if (key.startsWith('MCP_') && process.env[key]) {
						// Strip off the MCP_ prefix when passing to the MCP server? (Original behavior)
						// Keep the original behavior for consistency
						const envName = key.substring(4); // Remove 'MCP_'
						env[envName] = process.env[key] as string;
					}
				}

				// Split arguments string into an array
				const cmdArgs = cmdArgsRaw.split(' ').filter((arg) => arg !== ''); // Filter out empty strings

				transport = new StdioClientTransport({
					command: cmdCommand,
					args: cmdArgs,
					env: env, // Pass the combined environment
				});

				this.logger.debug(
					`Transport created for MCP client command: ${cmdCommand} ${cmdArgs.join(' ')}`,
				);
				this.logger.debug(`Using environment: ${JSON.stringify(env)}`); // Be careful logging sensitive env vars
			}

			// Add error handling to transport
			transport.onerror = (error) => {
				// Added check to avoid throwing if error is null/undefined
				if (error) {
					throw new NodeOperationError(this.getNode(), `Transport error: ${error}`);
				} else {
					this.logger.warn('Transport reported an error, but the error object was null.');
				}
			};

			// --- MCP Client Initialization and Operations (largely unchanged) ---
			const client = new Client(
				{
					// Use the modified node name or keep original
					name: `${this.description.name}-client`,
					version: '1.0.0',
				},
				{
					capabilities: {
						prompts: {},
						resources: {},
						tools: {},
					},
				},
			);

			try {
				await client.connect(transport);
				this.logger.debug('Client connected to MCP server');
			} catch (connectionError) {
				this.logger.error(`MCP client connection error: ${(connectionError as Error).message}`);
				throw new NodeOperationError(
					this.getNode(),
					`Failed to connect to MCP server: ${(connectionError as Error).message}`,
				);
			}

			// Create a RequestOptions object (timeout is now set based on connection type)
			const requestOptions: RequestOptions = {
				timeout: timeout, // Use the timeout determined earlier
			};

			// --- Switch statement for operations (unchanged logic) ---
			switch (operation) {
				case 'listResources': {
					const resources = await client.listResources(undefined, requestOptions);
					returnData.push({
						json: { resources },
					});
					break;
				}

				case 'listResourceTemplates': {
					const resourceTemplates = await client.listResourceTemplates(undefined, requestOptions);
					returnData.push({
						json: { resourceTemplates },
					});
					break;
				}

				case 'readResource': {
					const uri = this.getNodeParameter('resourceUri', 0) as string;
					const resource = await client.readResource({
						uri,
					}, requestOptions);
					returnData.push({
						json: { resource },
					});
					break;
				}

				case 'listTools': {
					const rawTools = await client.listTools(undefined, requestOptions);
					const tools = Array.isArray(rawTools)
						? rawTools
						: Array.isArray(rawTools?.tools)
							? rawTools.tools
							: Object.values(rawTools?.tools || {});

					if (!tools.length) {
						// Changed error to a warning and return empty list, might be valid
						this.logger.warn('No tools found from MCP client');
						returnData.push({ json: { tools: [] } });
						break;
						// throw new NodeOperationError(this.getNode(), 'No tools found from MCP client');
					}

					const aiTools = tools.map((tool: any) => {
						const paramSchema = tool.inputSchema?.properties
							? z.object(
								Object.entries(tool.inputSchema.properties).reduce(
									(acc: any, [key, prop]: [string, any]) => {
										let zodType: z.ZodType;

										switch (prop.type) {
											case 'string':
												zodType = z.string();
												break;
											case 'number':
												zodType = z.number();
												break;
											case 'integer':
												zodType = z.number().int();
												break;
											case 'boolean':
												zodType = z.boolean();
												break;
											case 'array':
												if (prop.items?.type === 'string') {
													zodType = z.array(z.string());
												} else if (prop.items?.type === 'number') {
													zodType = z.array(z.number());
												} else if (prop.items?.type === 'boolean') {
													zodType = z.array(z.boolean());
												} else {
													zodType = z.array(z.any());
												}
												break;
											case 'object':
												zodType = z.record(z.string(), z.any());
												break;
											default:
												zodType = z.any();
										}

										if (prop.description) {
											zodType = zodType.describe(prop.description);
										}

										if (!tool.inputSchema?.required?.includes(key)) {
											zodType = zodType.optional();
										}

										return {
											...acc,
											[key]: zodType,
										};
									},
									{},
								),
							)
							: z.object({});

						return new DynamicStructuredTool({
							name: tool.name,
							description: tool.description || `Execute the ${tool.name} tool`,
							schema: paramSchema,
							func: async (params) => {
								try {
									// IMPORTANT: Pass CallToolResultSchema and requestOptions here!
									const result = await client.callTool({
										name: tool.name,
										arguments: params,
									}, CallToolResultSchema, requestOptions); // Pass schema and options

									return typeof result === 'object' ? JSON.stringify(result) : String(result);
								} catch (error) {
									throw new NodeOperationError(
										this.getNode(),
										`Failed to execute ${tool.name}: ${(error as Error).message}`,
									);
								}
							},
						});
					});

					returnData.push({
						json: {
							tools: aiTools.map((t: DynamicStructuredTool) => ({
								name: t.name,
								description: t.description,
								schema: zodToJsonSchema(t.schema || {}),
							})),
						},
					});
					break;
				}

				case 'executeTool': {
					const toolName = this.getNodeParameter('toolName', 0) as string;
					let toolParams;

					try {
						const rawParams = this.getNodeParameter('toolParameters', 0);
						this.logger.debug(`Raw tool parameters: ${JSON.stringify(rawParams)}`);

						if (rawParams === undefined || rawParams === null) {
							toolParams = {};
						} else if (typeof rawParams === 'string') {
							if (!rawParams || rawParams.trim() === '') {
								toolParams = {};
							} else {
								toolParams = JSON.parse(rawParams);
							}
						} else if (typeof rawParams === 'object') {
							toolParams = rawParams;
						} else {
							try {
								toolParams = JSON.parse(JSON.stringify(rawParams));
							} catch (parseError) {
								throw new NodeOperationError(
									this.getNode(),
									`Invalid parameter type: ${typeof rawParams}`,
								);
							}
						}

						if (
							typeof toolParams !== 'object' ||
							toolParams === null ||
							Array.isArray(toolParams)
						) {
							throw new NodeOperationError(this.getNode(), 'Tool parameters must be a JSON object');
						}
					} catch (error) {
						throw new NodeOperationError(
							this.getNode(),
							`Failed to parse tool parameters: ${(error as Error).message
							}. Make sure the parameters are valid JSON.`,
						);
					}

					try {
						// Validate tool exists before executing (using requestOptions)
						const availableTools = await client.listTools(undefined, requestOptions);
						const toolsList = Array.isArray(availableTools)
							? availableTools
							: Array.isArray(availableTools?.tools)
								? availableTools.tools
								: Object.values(availableTools?.tools || {});

						const toolExists = toolsList.some((tool: any) => tool.name === toolName);

						if (!toolExists) {
							const availableToolNames = toolsList.map((t: any) => t.name).join(', ');
							throw new NodeOperationError(
								this.getNode(),
								`Tool '${toolName}' does not exist. Available tools: ${availableToolNames || 'None'}`,
							);
						}

						this.logger.debug(
							`Executing tool: ${toolName} with params: ${JSON.stringify(toolParams)}`,
						);

						// IMPORTANT: Pass CallToolResultSchema and requestOptions here!
						const result = await client.callTool({
							name: toolName,
							arguments: toolParams,
						}, CallToolResultSchema, requestOptions); // Pass schema and options

						this.logger.debug(`Tool executed successfully: ${JSON.stringify(result)}`);

						returnData.push({
							json: { result },
						});
					} catch (error) {
						// Catch errors from listTools or callTool
						throw new NodeOperationError(
							this.getNode(),
							`Failed to execute tool '${toolName}': ${(error as Error).message}`,
						);
					}
					break;
				}

				case 'listPrompts': {
					const prompts = await client.listPrompts(undefined, requestOptions);
					returnData.push({
						json: { prompts },
					});
					break;
				}

				case 'getPrompt': {
					const promptName = this.getNodeParameter('promptName', 0) as string;
					const prompt = await client.getPrompt({
						name: promptName,
					}, requestOptions);
					returnData.push({
						json: { prompt },
					});
					break;
				}

				default:
					throw new NodeOperationError(this.getNode(), `Operation ${operation} not supported`);
			}

			// --- Return data ---
			return [returnData];

		} catch (error) {
			// Log the error before potentially re-throwing or handling
			this.logger.error(`Error during MCP Client execution: ${(error as Error).message}`, { stack: (error as Error).stack });

			// Re-throw as NodeOperationError if it's not already one
			if (error instanceof NodeOperationError) {
				throw error;
			} else {
				throw new NodeOperationError(
					this.getNode(),
					`Failed to execute operation: ${(error as Error).message}`,
					{ cause: error }
				);
			}
		} finally {
			// --- Cleanup ---
			if (transport) {
				try {
					await transport.close();
					this.logger.debug('MCP transport closed successfully.');
				} catch (closeError) {
					this.logger.error(`Error closing MCP transport: ${(closeError as Error).message}`);
				}
			}
		}
	}
}