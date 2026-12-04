import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import type { GraphEdgeItem, GraphNodeItem } from "@/lib/graph/queries";

interface LayoutSimNode extends SimulationNodeDatum {
  id: string;
  x: number;
  y: number;
}

interface LayoutSimLink extends SimulationLinkDatum<LayoutSimNode> {
  source: string | LayoutSimNode;
  target: string | LayoutSimNode;
}

/**
 * Computes deterministic 2D coordinates for knowledge graph entities using a
 * bounded d3-force layout so nodes spread cleanly without overlapping.
 */
export function computeForceGraphLayout(
  nodes: GraphNodeItem[],
  edges: GraphEdgeItem[],
): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {};
  if (nodes.length === 0) {
    return positions;
  }

  const radius = Math.max(180, nodes.length * 28);
  const simNodes: LayoutSimNode[] = nodes.map((node, index) => {
    const angle = (index / Math.max(1, nodes.length)) * Math.PI * 2;
    return {
      id: node.id,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    };
  });

  const nodeIds = new Set(simNodes.map((n) => n.id));
  const simLinks: LayoutSimLink[] = edges
    .filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
    .map((edge) => ({
      source: edge.source,
      target: edge.target,
    }));

  const simulation = forceSimulation<LayoutSimNode>(simNodes)
    .force(
      "link",
      forceLink<LayoutSimNode, LayoutSimLink>(simLinks)
        .id((d) => d.id)
        .distance(220)
        .strength(0.7),
    )
    .force("charge", forceManyBody().strength(-520))
    .force("center", forceCenter(0, 0))
    .force("collide", forceCollide(125))
    .stop();

  const ticks = Math.min(180, 60 + nodes.length * 4);
  for (let i = 0; i < ticks; i += 1) {
    simulation.tick();
  }

  for (const node of simNodes) {
    positions[node.id] = {
      x: Math.round(node.x),
      y: Math.round(node.y),
    };
  }

  return positions;
}
