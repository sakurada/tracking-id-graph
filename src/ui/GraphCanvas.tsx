import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { t } from '../shared/i18n';
import type {
  GraphData,
  GraphIdNode,
  GraphLink,
  GraphNode,
  GraphSiteNode,
} from '../shared/types';

interface GraphCanvasProps {
  data: GraphData;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onToggleGroup: (groupKey: string) => void;
}

interface TooltipState {
  x: number;
  y: number;
  node?: GraphNode;
  link?: GraphLink;
}

const SITE_CARD_W = 156;
const SITE_CARD_H = 36;
const ID_CARD_W = 236;
const ID_CARD_H = 40;
const HEADER_CARD_H = 32;
const CHILD_INDENT = 20;
const CHILD_CARD_W = ID_CARD_W - CHILD_INDENT;
const CHILD_CARD_H = 34;

function getLinkEndpointId(endpoint: string | GraphNode): string {
  return typeof endpoint === 'string' ? endpoint : endpoint.id;
}

function getSourceStrokeColor(group: GraphLink['primarySourceGroup'], isShared: boolean): string {
  if (group === 'network') return isShared ? '#fb7185' : '#38bdf8';
  if (group === 'cookie') return '#f59e0b';
  return '#10b981';
}

function getSourceDashArray(group: GraphLink['primarySourceGroup']): string | null {
  if (group === 'cookie') return '6 3';
  if (group === 'storage') return '2 3';
  return null;
}

function truncateText(text: string, maxChars: number): string {
  return text.length > maxChars ? text.slice(0, maxChars - 1) + '…' : text;
}

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  data,
  selectedNodeId,
  onSelectNode,
  onToggleGroup,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const fitTransformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);
  const [size, setSize] = useState({ width: 640, height: 480 });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Build adjacency map (propagate expanded group children's site links to header for crisp group highlighting)
  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const addEdge = (a: string, b: string) => {
      if (!map.has(a)) map.set(a, new Set());
      if (!map.has(b)) map.set(b, new Set());
      map.get(a)!.add(b);
      map.get(b)!.add(a);
    };

    const childrenByHeader = new Map<string, string[]>();
    for (const link of data.links) {
      const s = getLinkEndpointId(link.source);
      const t = getLinkEndpointId(link.target);
      addEdge(s, t);
      if (link.isHierarchy) {
        const arr = childrenByHeader.get(s) ?? [];
        arr.push(t);
        childrenByHeader.set(s, arr);
      }
    }

    for (const [headerId, childIds] of childrenByHeader.entries()) {
      const headerSet = map.get(headerId);
      if (!headerSet) continue;
      for (const cid of childIds) {
        const childNeighbors = map.get(cid);
        if (!childNeighbors) continue;
        for (const n of childNeighbors) {
          headerSet.add(n);
        }
      }
    }

    return map;
  }, [data.links]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const { width, height } = size;

    const rootG = svg.append('g').attr('class', 'graph-root');
    const guidesLayer = rootG.append('g').attr('class', 'guides-layer');
    const linksLayer = rootG.append('g').attr('class', 'links-layer');
    const linkLabelsLayer = rootG.append('g').attr('class', 'link-labels-layer');
    const nodesLayer = rootG.append('g').attr('class', 'nodes-layer');

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.18, 3.5])
      .on('zoom', (event) => {
        rootG.attr('transform', event.transform.toString());
      });

    zoomBehaviorRef.current = zoom;
    svg.call(zoom);
    svg.on('click', (event) => {
      if (event.target === svgEl) {
        onSelectNode(null);
      }
    });

    const nodes: GraphNode[] = data.nodes.map((n) => ({ ...n }));
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const renderLinks: GraphLink[] = data.links
      .filter((l) => !l.isHierarchy)
      .map((l) => ({
        ...l,
        source: getLinkEndpointId(l.source),
        target: getLinkEndpointId(l.target),
      }));

    const siteNodes = nodes.filter((n): n is GraphSiteNode => n.kind === 'site');
    const idNodes = nodes.filter((n): n is GraphIdNode => n.kind === 'tracking_id');

    // Bipartite layout: visited sites on the left, tracking IDs/trackers on the right
    const colGap = Math.max(340, Math.min(540, width * 0.56));
    const leftX = SITE_CARD_W / 2 + 28;
    const rightX = leftX + colGap;

    const sortedSites = [...siteNodes].sort((a, b) => b.sharedIdCount - a.sharedIdCount);

    const topPad = 40;
    let cursorY = topPad;
    const idPositions: Array<{ node: GraphIdNode; y: number }> = [];

    idNodes.forEach((node, idx) => {
      const prev = idx > 0 ? idNodes[idx - 1] : null;
      if (idx > 0) {
        if (node.parentGroupKey && prev?.isGroupHeader && prev.groupKey === node.parentGroupKey) {
          cursorY += 39;
        } else if (node.parentGroupKey && prev?.parentGroupKey === node.parentGroupKey) {
          cursorY += 40;
        } else if (prev?.parentGroupKey && !node.parentGroupKey) {
          cursorY += 54;
        } else {
          cursorY += 50;
        }
      }
      idPositions.push({ node, y: cursorY });
    });

    const totalIdH = idPositions.length > 0 ? idPositions[idPositions.length - 1].y - topPad : 0;
    const siteRowStep = 52;
    const totalSiteH = Math.max(0, (sortedSites.length - 1) * siteRowStep);
    const maxColH = Math.max(totalSiteH, totalIdH);

    const siteStartY = topPad + (maxColH - totalSiteH) / 2;
    const idOffsetY = (maxColH - totalIdH) / 2;

    sortedSites.forEach((node, idx) => {
      node.x = leftX;
      node.y = siteStartY + idx * siteRowStep;
    });
    idPositions.forEach(({ node, y }) => {
      node.x = node.parentGroupKey ? rightX + CHILD_INDENT / 2 : rightX;
      node.y = y + idOffsetY;
    });

    // Auto-fit viewport transform
    const contentMinX = leftX - SITE_CARD_W / 2 - 16;
    const contentMaxX = rightX + ID_CARD_W / 2 + 16;
    const contentMinY = topPad - ID_CARD_H / 2 - 16;
    const contentMaxY = topPad + maxColH + ID_CARD_H / 2 + 24;
    const contentW = Math.max(1, contentMaxX - contentMinX);
    const contentH = Math.max(1, contentMaxY - contentMinY);

    const availW = Math.max(180, width - 24);
    const availH = Math.max(180, height - 64);

    const fitScale = Math.min(1.05, availW / contentW, availH / contentH);
    const scale = Math.max(0.55, fitScale);
    const tx = (width - contentW * scale) / 2 - contentMinX * scale;
    const ty =
      contentH * scale <= availH
        ? (availH - contentH * scale) / 2 - contentMinY * scale
        : 16 - contentMinY * scale;

    const initialTransform = d3.zoomIdentity.translate(tx, ty).scale(scale);
    fitTransformRef.current = initialTransform;
    svg.call(zoom.transform, initialTransform);

    const renderTreeGuides = () => {
      guidesLayer.selectAll('*').remove();
      const headers = idNodes.filter((n) => n.isGroupHeader && n.groupKey);
      for (const header of headers) {
        const children = idNodes.filter((n) => n.parentGroupKey === header.groupKey);
        if (!children.length || header.x === undefined || header.y === undefined) continue;

        const trunkX = header.x - ID_CARD_W / 2 + 10;
        const startY = header.y + HEADER_CARD_H / 2;
        const lastChild = children[children.length - 1];
        const endY = lastChild.y ?? startY;

        guidesLayer
          .append('line')
          .attr('x1', trunkX)
          .attr('y1', startY)
          .attr('x2', trunkX)
          .attr('y2', endY)
          .attr('stroke', header.color)
          .attr('stroke-opacity', 0.55)
          .attr('stroke-width', 1.6);

        for (const child of children) {
          if (child.x === undefined || child.y === undefined) continue;
          const childLeft = child.x - CHILD_CARD_W / 2;
          guidesLayer
            .append('line')
            .attr('x1', trunkX)
            .attr('y1', child.y)
            .attr('x2', childLeft)
            .attr('y2', child.y)
            .attr('stroke', header.color)
            .attr('stroke-opacity', 0.55)
            .attr('stroke-width', 1.6);
        }
      }
    };

    // Draw Links
    const linkPaths = linksLayer
      .selectAll<SVGPathElement, GraphLink>('path')
      .data(renderLinks, (d) => d.id)
      .join('path')
      .attr('fill', 'none')
      .attr('stroke', (d) => getSourceStrokeColor(d.primarySourceGroup, d.isShared))
      .attr('stroke-width', (d) =>
        d.isShared ? Math.min(3.4, 1.5 + Math.log2(d.count + 1) * 0.55) : 1.3
      )
      .attr('stroke-opacity', (d) => (d.isShared ? 0.62 : 0.32))
      .attr('stroke-dasharray', (d) => getSourceDashArray(d.primarySourceGroup))
      .style('cursor', 'pointer')
      .on('mouseenter', function (event, d) {
        d3.select(this).attr('stroke-opacity', 1).attr('stroke-width', 3.4);
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setTooltip({
            x: event.clientX - rect.left + 12,
            y: event.clientY - rect.top + 12,
            link: d,
          });
        }
      })
      .on('mousemove', (event, d) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setTooltip({
            x: event.clientX - rect.left + 12,
            y: event.clientY - rect.top + 12,
            link: d,
          });
        }
      })
      .on('mouseleave', function (_, d) {
        d3.select(this)
          .attr('stroke-opacity', d.isShared ? 0.62 : 0.32)
          .attr(
            'stroke-width',
            d.isShared ? Math.min(3.4, 1.5 + Math.log2(d.count + 1) * 0.55) : 1.3
          );
        setTooltip(null);
      })
      .on('click', (event, d) => {
        event.stopPropagation();
        onSelectNode(d.targetNodeId);
      });

    const showEdgeLabels = renderLinks.length <= 16;
    const linkLabels = linkLabelsLayer
      .selectAll<SVGTextElement, GraphLink>('text')
      .data(showEdgeLabels ? renderLinks : [], (d) => d.id)
      .join('text')
      .attr('text-anchor', 'middle')
      .attr('font-size', '9.5px')
      .attr('font-family', 'ui-monospace, Menlo, monospace')
      .attr('fill', '#94a3b8')
      .attr('pointer-events', 'none')
      .text((d) => d.keyNames[0] ?? '');

    // Draw Nodes
    const nodeGroups = nodesLayer
      .selectAll<SVGGElement, GraphNode>('g.node')
      .data(nodes, (d) => d.id)
      .join('g')
      .attr('class', 'node')
      .style('cursor', 'pointer')
      .on('mouseenter', (event, d) => {
        setHoveredNodeId(d.id);
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setTooltip({
            x: event.clientX - rect.left + 14,
            y: event.clientY - rect.top + 14,
            node: d,
          });
        }
      })
      .on('mousemove', (event, d) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          setTooltip({
            x: event.clientX - rect.left + 14,
            y: event.clientY - rect.top + 14,
            node: d,
          });
        }
      })
      .on('mouseleave', () => {
        setHoveredNodeId(null);
        setTooltip(null);
      })
      .on('click', (event, d) => {
        event.stopPropagation();
        if (d.kind === 'tracking_id' && d.grouped && d.groupKey) {
          onToggleGroup(d.groupKey);
          onSelectNode(d.id);
          return;
        }
        onSelectNode(d.id);
      });

    // Site nodes
    const siteSelection = nodeGroups.filter((d) => d.kind === 'site');
    siteSelection
      .append('rect')
      .attr('class', 'site-card-rect')
      .attr('x', -SITE_CARD_W / 2)
      .attr('y', -SITE_CARD_H / 2)
      .attr('width', SITE_CARD_W)
      .attr('height', SITE_CARD_H)
      .attr('rx', 10)
      .attr('fill', '#111d33')
      .attr('stroke', '#38bdf8')
      .attr('stroke-width', 1.8);

    siteSelection
      .append('circle')
      .attr('cx', -SITE_CARD_W / 2 + 14)
      .attr('cy', 0)
      .attr('r', 4.5)
      .attr('fill', '#38bdf8');

    siteSelection
      .append('text')
      .attr('x', -SITE_CARD_W / 2 + 25)
      .attr('y', -2)
      .attr('font-size', '11px')
      .attr('font-weight', '600')
      .attr('fill', '#f1f5f9')
      .text((d) => truncateText(d.label, 19));

    siteSelection
      .append('text')
      .attr('x', -SITE_CARD_W / 2 + 25)
      .attr('y', 11)
      .attr('font-size', '9.5px')
      .attr('fill', '#94a3b8')
      .text((d) => {
        const s = d as GraphSiteNode;
        return t('siteCardSub', { shared: s.sharedIdCount, total: s.trackingIdCount });
      });

    // Tracking ID nodes
    const idSelection = nodeGroups.filter((d) => d.kind === 'tracking_id');

    // 1) Expanded Group Header bar
    const headerSel = idSelection.filter((d) => Boolean((d as GraphIdNode).isGroupHeader));
    headerSel
      .append('rect')
      .attr('class', 'id-card-rect')
      .attr('x', -ID_CARD_W / 2)
      .attr('y', -HEADER_CARD_H / 2)
      .attr('width', ID_CARD_W)
      .attr('height', HEADER_CARD_H)
      .attr('rx', 8)
      .attr('fill', '#17233a')
      .attr('stroke', (d) => (d as GraphIdNode).color)
      .attr('stroke-width', 1.8);

    headerSel
      .append('text')
      .attr('x', -ID_CARD_W / 2 + 12)
      .attr('y', 0)
      .attr('dy', '0.35em')
      .attr('font-size', '11px')
      .attr('font-weight', '700')
      .attr('fill', (d) => (d as GraphIdNode).color)
      .text('▾');

    headerSel
      .append('text')
      .attr('x', -ID_CARD_W / 2 + 26)
      .attr('y', 0)
      .attr('dy', '0.35em')
      .attr('font-size', '11px')
      .attr('font-weight', '700')
      .attr('fill', '#f8fafc')
      .text((d) => truncateText(d.label, 20));

    headerSel
      .append('rect')
      .attr('x', ID_CARD_W / 2 - 58)
      .attr('y', -9)
      .attr('width', 50)
      .attr('height', 18)
      .attr('rx', 9)
      .attr('fill', (d) => (d as GraphIdNode).color)
      .attr('fill-opacity', 0.24);

    headerSel
      .append('text')
      .attr('x', ID_CARD_W / 2 - 33)
      .attr('y', 0)
      .attr('text-anchor', 'middle')
      .attr('dy', '0.35em')
      .attr('font-size', '9px')
      .attr('font-weight', '700')
      .attr('fill', '#f8fafc')
      .text((d) => t('collapseBadge', { count: (d as GraphIdNode).memberCount }));

    // 2) Expanded Child ID card
    const childSel = idSelection.filter((d) => Boolean((d as GraphIdNode).parentGroupKey));
    childSel
      .append('rect')
      .attr('class', 'id-card-rect')
      .attr('x', -CHILD_CARD_W / 2)
      .attr('y', -CHILD_CARD_H / 2)
      .attr('width', CHILD_CARD_W)
      .attr('height', CHILD_CARD_H)
      .attr('rx', 8)
      .attr('fill', '#0d1526')
      .attr('stroke', (d) => (d as GraphIdNode).color)
      .attr('stroke-width', 1.4);

    childSel
      .append('circle')
      .attr('cx', -CHILD_CARD_W / 2 + 15)
      .attr('cy', 0)
      .attr('r', 9.5)
      .attr('fill', (d) => (d as GraphIdNode).color)
      .attr('fill-opacity', 0.2)
      .attr('stroke', (d) => (d as GraphIdNode).color)
      .attr('stroke-width', 1.2);

    childSel
      .append('text')
      .attr('x', -CHILD_CARD_W / 2 + 15)
      .attr('y', 0)
      .attr('text-anchor', 'middle')
      .attr('dy', '0.35em')
      .attr('font-size', '9.5px')
      .attr('font-weight', '700')
      .attr('fill', '#f8fafc')
      .text((d) => String((d as GraphIdNode).siteCount));

    childSel
      .append('text')
      .attr('x', -CHILD_CARD_W / 2 + 31)
      .attr('y', -3)
      .attr('font-size', '10.5px')
      .attr('font-weight', '600')
      .attr('font-family', 'ui-monospace, Menlo, monospace')
      .attr('fill', '#e2e8f0')
      .text((d) => truncateText(d.label, 22));

    childSel
      .append('text')
      .attr('x', -CHILD_CARD_W / 2 + 31)
      .attr('y', 10)
      .attr('font-size', '9px')
      .attr('font-family', 'ui-monospace, Menlo, monospace')
      .attr('fill', '#94a3b8')
      .text((d) => truncateText((d as GraphIdNode).shortValue, 26));

    // 3) Regular (collapsed group or standalone single ID) card
    const regularSel = idSelection.filter(
      (d) => !(d as GraphIdNode).isGroupHeader && !(d as GraphIdNode).parentGroupKey
    );
    regularSel
      .append('rect')
      .attr('class', 'id-card-rect')
      .attr('x', -ID_CARD_W / 2)
      .attr('y', -ID_CARD_H / 2)
      .attr('width', ID_CARD_W)
      .attr('height', ID_CARD_H)
      .attr('rx', 10)
      .attr('fill', '#0f172a')
      .attr('stroke', (d) => (d as GraphIdNode).color)
      .attr('stroke-width', (d) => ((d as GraphIdNode).isShared ? 1.9 : 1.3));

    regularSel
      .append('circle')
      .attr('cx', -ID_CARD_W / 2 + 18)
      .attr('cy', 0)
      .attr('r', 11)
      .attr('fill', (d) => (d as GraphIdNode).color)
      .attr('fill-opacity', 0.22)
      .attr('stroke', (d) => (d as GraphIdNode).color)
      .attr('stroke-width', 1.4);

    regularSel
      .append('text')
      .attr('x', -ID_CARD_W / 2 + 18)
      .attr('y', 0)
      .attr('text-anchor', 'middle')
      .attr('dy', '0.35em')
      .attr('font-size', '10.5px')
      .attr('font-weight', '700')
      .attr('fill', '#f8fafc')
      .text((d) => String((d as GraphIdNode).siteCount));

    regularSel
      .append('text')
      .attr('x', -ID_CARD_W / 2 + 36)
      .attr('y', -3)
      .attr('font-size', '11px')
      .attr('font-weight', '600')
      .attr('fill', '#f1f5f9')
      .text((d) => {
        const idn = d as GraphIdNode;
        return truncateText(idn.label, idn.memberCount > 1 ? 18 : 26);
      });

    regularSel
      .append('text')
      .attr('x', -ID_CARD_W / 2 + 36)
      .attr('y', 11)
      .attr('font-size', '9.5px')
      .attr('font-family', 'ui-monospace, Menlo, monospace')
      .attr('fill', '#94a3b8')
      .text((d) => truncateText((d as GraphIdNode).shortValue, 28));

    const groupedCards = regularSel.filter((d) => (d as GraphIdNode).memberCount > 1);
    groupedCards
      .append('rect')
      .attr('x', ID_CARD_W / 2 - 56)
      .attr('y', -14)
      .attr('width', 50)
      .attr('height', 16)
      .attr('rx', 8)
      .attr('fill', (d) => (d as GraphIdNode).color)
      .attr('fill-opacity', 0.25);

    groupedCards
      .append('text')
      .attr('x', ID_CARD_W / 2 - 31)
      .attr('y', -6)
      .attr('text-anchor', 'middle')
      .attr('dy', '0.35em')
      .attr('font-size', '9px')
      .attr('font-weight', '700')
      .attr('fill', '#f8fafc')
      .text((d) => `▸ ${(d as GraphIdNode).memberCount} IDs`);

    const renderPositions = () => {
      renderTreeGuides();

      linkPaths.attr('d', (d) => {
        const s = typeof d.source === 'string' ? nodeById.get(d.source) : d.source;
        const t = typeof d.target === 'string' ? nodeById.get(d.target) : d.target;
        if (
          !s ||
          !t ||
          s.x === undefined ||
          s.y === undefined ||
          t.x === undefined ||
          t.y === undefined
        ) {
          return '';
        }
        const sx = s.x + SITE_CARD_W / 2;
        const targetHalfW =
          t.kind === 'tracking_id' && t.parentGroupKey ? CHILD_CARD_W / 2 : ID_CARD_W / 2;
        const tx = t.x - targetHalfW;
        const midX = (sx + tx) / 2;
        return `M ${sx} ${s.y} C ${midX} ${s.y}, ${midX} ${t.y}, ${tx} ${t.y}`;
      });

      if (showEdgeLabels) {
        linkLabels
          .attr('x', (d) => {
            const s = typeof d.source === 'string' ? nodeById.get(d.source) : d.source;
            const t = typeof d.target === 'string' ? nodeById.get(d.target) : d.target;
            if (!s || !t) return 0;
            return ((s.x ?? 0) + (t.x ?? 0)) / 2;
          })
          .attr('y', (d) => {
            const s = typeof d.source === 'string' ? nodeById.get(d.source) : d.source;
            const t = typeof d.target === 'string' ? nodeById.get(d.target) : d.target;
            if (!s || !t) return 0;
            return ((s.y ?? 0) + (t.y ?? 0)) / 2 - 4;
          });
      }

      nodeGroups.attr('transform', (d) => `translate(${d.x ?? 0}, ${d.y ?? 0})`);
    };

    const dragBipartite = d3
      .drag<SVGGElement, GraphNode>()
      .on('drag', (event, d) => {
        d.x = event.x;
        d.y = event.y;
        renderPositions();
      });
    nodeGroups.call(dragBipartite);
    renderPositions();
  }, [data, size, onSelectNode, onToggleGroup]);

  // Apply selection & hover highlighting
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const svg = d3.select(svgEl);
    const activeId = hoveredNodeId ?? selectedNodeId;
    const neighbors = activeId ? adjacency.get(activeId) ?? new Set<string>() : null;

    svg.selectAll<SVGGElement, GraphNode>('g.node').each(function (d) {
      const g = d3.select(this);
      const isSelected = d.id === selectedNodeId;
      const isConnected = !activeId || d.id === activeId || neighbors?.has(d.id);
      g.transition()
        .duration(140)
        .style('opacity', isConnected ? 1 : 0.18);

      if (d.kind === 'site') {
        g.select('rect.site-card-rect')
          .attr('stroke', isSelected ? '#ffffff' : '#38bdf8')
          .attr('stroke-width', isSelected ? 2.8 : 1.8);
      } else {
        const idn = d as GraphIdNode;
        g.select('rect.id-card-rect')
          .attr('stroke', isSelected ? '#ffffff' : idn.color)
          .attr('stroke-width', isSelected ? 2.6 : idn.isShared ? 1.8 : 1.3);
      }
    });

    svg.selectAll<SVGPathElement, GraphLink>('g.links-layer path').each(function (l) {
      const s = getLinkEndpointId(l.source);
      const t = getLinkEndpointId(l.target);
      const isConnected =
        !activeId ||
        s === activeId ||
        t === activeId ||
        (neighbors?.has(s) && neighbors?.has(t));
      d3.select(this)
        .transition()
        .duration(140)
        .attr('stroke-opacity', isConnected ? (activeId ? 0.95 : l.isShared ? 0.62 : 0.32) : 0.06);
    });

    svg.selectAll<SVGTextElement, GraphLink>('g.link-labels-layer text').each(function (l) {
      const s = getLinkEndpointId(l.source);
      const t = getLinkEndpointId(l.target);
      const isConnected = !activeId || s === activeId || t === activeId;
      d3.select(this)
        .transition()
        .duration(140)
        .style('opacity', isConnected ? 0.95 : 0.06);
    });
  }, [hoveredNodeId, selectedNodeId, adjacency]);

  const handleZoom = (factor: number) => {
    const svgEl = svgRef.current;
    if (!svgEl || !zoomBehaviorRef.current) return;
    d3.select(svgEl).transition().duration(220).call(zoomBehaviorRef.current.scaleBy, factor);
  };

  const handleResetZoom = () => {
    const svgEl = svgRef.current;
    if (!svgEl || !zoomBehaviorRef.current) return;
    d3.select(svgEl)
      .transition()
      .duration(260)
      .call(zoomBehaviorRef.current.transform, fitTransformRef.current);
  };

  return (
    <div className="graph-container" ref={containerRef}>
      <svg ref={svgRef} className="graph-svg" />

      <div className="graph-controls">
        <button className="btn btn-icon-only" title={t('zoomIn')} onClick={() => handleZoom(1.25)}>
          <ZoomIn size={15} />
        </button>
        <button className="btn btn-icon-only" title={t('zoomOut')} onClick={() => handleZoom(0.8)}>
          <ZoomOut size={15} />
        </button>
        <button
          className="btn btn-icon-only"
          title={t('resetZoom')}
          onClick={handleResetZoom}
        >
          <Maximize2 size={15} />
        </button>
      </div>

      <div className="graph-legend">
        <span className="legend-item">
          <span className="chip-dot" style={{ background: '#38bdf8' }} />
          {t('legendSite')}
        </span>
        <span className="legend-item">
          <span className="chip-dot" style={{ background: '#f43f5e' }} />
          {t('legendSharedId')}
        </span>
        <span className="legend-item">
          <span className="legend-line solid-shared" />
          {t('legendNetworkShared')}
        </span>
        <span className="legend-item">
          <span className="legend-line solid" />
          {t('legendNetworkSingle')}
        </span>
        <span className="legend-item">
          <span className="legend-line dashed" />
          {t('legendCookie')}
        </span>
        <span className="legend-item">
          <span className="legend-line dotted" />
          {t('legendStorage')}
        </span>
      </div>

      {tooltip && (
        <div
          className="graph-tooltip"
          style={{
            left: Math.min(tooltip.x, size.width - 260),
            top: Math.min(tooltip.y, size.height - 110),
          }}
        >
          {tooltip.node?.kind === 'site' && (
            <>
              <div className="tooltip-title">{tooltip.node.siteDomain}</div>
              <div className="tooltip-meta">
                {t('tooltipSiteMeta', {
                  pages: tooltip.node.pageCount,
                  shared: tooltip.node.sharedIdCount,
                  total: tooltip.node.trackingIdCount,
                })}
              </div>
            </>
          )}
          {tooltip.node?.kind === 'tracking_id' && (
            <>
              <div className="tooltip-title">
                {tooltip.node.label}
                {tooltip.node.memberCount > 1 ? ` (${tooltip.node.memberCount} IDs)` : ''}
              </div>
              <div className="tooltip-mono">{tooltip.node.shortValue}</div>
              <div className="tooltip-meta">
                {t('tooltipIdSites', { count: tooltip.node.siteCount })}
                {tooltip.node.grouped
                  ? tooltip.node.isExpanded
                    ? t('tooltipClickCollapse')
                    : t('tooltipClickExpand')
                  : t('tooltipKeys', { keys: tooltip.node.keyNames.slice(0, 3).join(', ') })}
              </div>
            </>
          )}
          {tooltip.link && (
            <>
              <div className="tooltip-title">{tooltip.link.siteDomain}</div>
              <div className="tooltip-meta">
                {t('tooltipLinkKey')} <code>{tooltip.link.keyNames.slice(0, 4).join(', ')}</code>
                <br />
                {t('tooltipLinkTarget', {
                  targets: tooltip.link.targetDomains.slice(0, 2).join(', '),
                })}
                <br />
                {t('tooltipLinkCount', { count: tooltip.link.count })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
