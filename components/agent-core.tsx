"use client"

import { useState } from "react"
import {
  BarChart3,
  ShieldCheck,
  Bot,
  ShoppingCart,
  MessageSquare,
  Cpu,
  X,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

type Metric = { label: string; value: string }

type Node = {
  id: string
  icon: LucideIcon
  label: string
  angle: number
  coreText: string
  summary: string
  metrics: Metric[]
  trend: number[]
}

const nodes: Node[] = [
  {
    id: "analytics",
    icon: BarChart3,
    label: "Analytics",
    angle: -90,
    coreText: "Analyzing Data...",
    summary: "Streaming insights across 6 live data pipelines with anomaly scoring.",
    metrics: [
      { label: "Events / min", value: "18,402" },
      { label: "Anomalies", value: "3" },
      { label: "Models live", value: "12" },
    ],
    trend: [30, 42, 38, 55, 48, 64, 60, 78],
  },
  {
    id: "security",
    icon: ShieldCheck,
    label: "Security",
    angle: -30,
    coreText: "Securing Firewall...",
    summary: "Continuously monitoring perimeter traffic and auto-mitigating threats.",
    metrics: [
      { label: "Active threats", value: "2" },
      { label: "Blocked / hr", value: "1,140" },
      { label: "Compliance", value: "100%" },
    ],
    trend: [12, 20, 16, 9, 22, 14, 8, 5],
  },
  {
    id: "robotics",
    icon: Bot,
    label: "Robotics",
    angle: 30,
    coreText: "Coordinating Fleet...",
    summary: "Orchestrating autonomous units with real-time path planning.",
    metrics: [
      { label: "Units online", value: "48" },
      { label: "Tasks / min", value: "326" },
      { label: "Avg battery", value: "81%" },
    ],
    trend: [40, 38, 44, 50, 46, 52, 58, 60],
  },
  {
    id: "commerce",
    icon: ShoppingCart,
    label: "Commerce",
    angle: 90,
    coreText: "Processing Commerce...",
    summary: "Optimizing pricing and inventory against live demand signals.",
    metrics: [
      { label: "Orders / min", value: "892" },
      { label: "Conversion", value: "4.6%" },
      { label: "Revenue", value: "$1.2M" },
    ],
    trend: [50, 55, 52, 60, 66, 70, 68, 82],
  },
  {
    id: "messaging",
    icon: MessageSquare,
    label: "Messaging",
    angle: 150,
    coreText: "Routing Messages...",
    summary: "Resolving customer conversations with autonomous reply agents.",
    metrics: [
      { label: "Threads", value: "2,318" },
      { label: "Auto-resolved", value: "78%" },
      { label: "CSAT", value: "4.8" },
    ],
    trend: [25, 30, 28, 36, 40, 38, 44, 48],
  },
  {
    id: "compute",
    icon: Cpu,
    label: "Compute",
    angle: 210,
    coreText: "Scaling Compute...",
    summary: "Balancing inference load across the autonomous agent cluster.",
    metrics: [
      { label: "GPU usage", value: "72%" },
      { label: "Nodes", value: "64" },
      { label: "Avg latency", value: "42ms" },
    ],
    trend: [60, 64, 58, 70, 66, 74, 72, 80],
  },
]

function MiniChart({ points, className }: { points: number[]; className?: string }) {
  const w = 240
  const h = 64
  const max = Math.max(...points)
  const min = Math.min(...points)
  const range = max - min || 1
  const path = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * w
      const y = h - ((p - min) / range) * (h - 10) - 5
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(" ")
  const area = `${path} L${w},${h} L0,${h} Z`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={cn("h-16 w-full", className)} preserveAspectRatio="none">
      <defs>
        <linearGradient id="nodeArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#00d4b2" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#00d4b2" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#nodeArea)" />
      <path d={path} fill="none" stroke="#00d4b2" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function AgentCore() {
  const radius = 42 // percentage of container
  const [activeId, setActiveId] = useState<string | null>(null)
  const active = nodes.find((n) => n.id === activeId) ?? null

  return (
    <div className="relative w-full max-w-md">
      <div className="relative mx-auto aspect-square w-full select-none">
        {/* Outer rotating ring */}
        <div className="absolute inset-0 animate-spin-slow rounded-full border border-dashed border-accent/30" />
        <div className="absolute inset-[10%] animate-spin-reverse rounded-full border border-primary/30" />
        <div className="absolute inset-[22%] animate-pulse-ring rounded-full border border-accent/40 bg-accent/5" />

        {/* Connecting lines */}
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          fill="none"
          aria-hidden="true"
        >
          {nodes.map((node) => {
            const rad = (node.angle * Math.PI) / 180
            const x = 50 + radius * Math.cos(rad)
            const y = 50 + radius * Math.sin(rad)
            const isActive = node.id === activeId
            return (
              <line
                key={node.label}
                x1="50"
                y1="50"
                x2={x}
                y2={y}
                stroke={isActive ? "#00d4b2" : "url(#lineGrad)"}
                strokeWidth={isActive ? "0.9" : "0.5"}
                strokeDasharray="1.5 1.5"
                className="transition-all duration-300"
              />
            )
          })}
          <defs>
            <linearGradient id="lineGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#00d4b2" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#0070f3" stopOpacity="0.2" />
            </linearGradient>
          </defs>
        </svg>

        {/* Center core */}
        <div
          className={cn(
            "absolute left-1/2 top-1/2 flex h-28 w-28 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border bg-card px-3 text-center transition-all duration-300",
            active
              ? "border-accent shadow-[0_0_56px_-6px_rgba(0,212,178,0.85)]"
              : "border-accent/40 shadow-[0_0_40px_-8px_rgba(0,212,178,0.6)]",
          )}
        >
          {active ? (
            <active.icon className="h-7 w-7 text-accent" strokeWidth={2} />
          ) : (
            <Cpu className="h-7 w-7 text-accent" strokeWidth={2} />
          )}
          <span className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Agent Core
          </span>
          <span className="flex items-center gap-1 text-[10px] font-medium text-accent">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
            {active ? active.coreText : "Live"}
          </span>
        </div>

        {/* Nodes */}
        {nodes.map((node, i) => {
          const rad = (node.angle * Math.PI) / 180
          const x = 50 + radius * Math.cos(rad)
          const y = 50 + radius * Math.sin(rad)
          const Icon = node.icon
          const isActive = node.id === activeId
          return (
            <div
              key={node.label}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              <button
                type="button"
                onClick={() => setActiveId((cur) => (cur === node.id ? null : node.id))}
                aria-pressed={isActive}
                aria-label={`${node.label} agent`}
                className={cn(
                  "flex flex-col items-center gap-1.5 transition-transform duration-300 hover:scale-110 focus:outline-none focus-visible:scale-110",
                  !isActive && "animate-float-y",
                )}
                style={{ animationDelay: `${i * 0.4}s` }}
              >
                <span
                  className={cn(
                    "flex h-12 w-12 items-center justify-center rounded-xl border bg-card/90 text-accent shadow-lg backdrop-blur transition-all duration-300 sm:h-14 sm:w-14",
                    isActive
                      ? "animate-pulse-ring border-accent bg-accent/15 shadow-[0_0_24px_-2px_rgba(0,212,178,0.9)]"
                      : "border-border",
                  )}
                >
                  <Icon className="h-5 w-5 sm:h-6 sm:w-6" strokeWidth={2} />
                </span>
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-colors duration-300",
                    isActive ? "bg-accent text-accent-foreground" : "bg-secondary/80 text-foreground",
                  )}
                >
                  {node.label}
                </span>
              </button>
            </div>
          )
        })}
      </div>

      {/* Detail panel */}
      <div
        className={cn(
          "overflow-hidden transition-all duration-300",
          active ? "mt-6 max-h-[420px] opacity-100" : "mt-0 max-h-0 opacity-0",
        )}
        aria-hidden={!active}
      >
        {active && (
          <div className="rounded-2xl border border-accent/40 bg-card/90 p-4 shadow-xl backdrop-blur">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent/15 text-accent">
                  <active.icon className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-foreground">{active.label} Agent</p>
                  <p className="flex items-center gap-1.5 text-xs font-medium text-accent">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                    {active.coreText}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveId(null)}
                aria-label="Close details"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{active.summary}</p>

            <div className="mt-4 grid grid-cols-3 gap-2">
              {active.metrics.map((m) => (
                <div key={m.label} className="rounded-lg border border-border bg-secondary/40 p-2.5 text-center">
                  <span className="block text-sm font-semibold text-foreground">{m.value}</span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">{m.label}</span>
                </div>
              ))}
            </div>

            <div className="mt-3 rounded-lg border border-border bg-[#04101d] p-3">
              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Live trend
              </span>
              <MiniChart points={active.trend} className="mt-2" />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
