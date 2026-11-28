"use client";

import { useMutation, useQuery } from "convex/react";
import { useState, type FormEvent } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ActionButton } from "@/components/ActionButton";
import { ToolCard } from "@/components/ToolCard";
import { friendlyError } from "@/lib/errors";
import { useToday } from "@/lib/useToday";

const categories = ["power_tools", "garden", "kitchen", "camping", "other"] as const;
const conditions = ["new", "good", "fair", "worn"] as const;

export default function ListingsPage() {
  const clock = useToday();
  const tools = useQuery(api.tools.mine, clock ? { today: clock.today } : "skip");
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<(typeof categories)[number]>("other");
  const [condition, setCondition] = useState<(typeof conditions)[number]>("good");
  const [description, setDescription] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    try {
      if (editing) {
        await update({ toolId: editing, name, category, condition, description });
      } else {
        await create({ name, category, condition, description });
      }
      setEditing(null);
      setName("");
      setDescription("");
    } catch (error) {
      setMessage(friendlyError(error));
    }
  }

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold">My listings</h1>
      {message ? <p role="alert">{message}</p> : null}
      <form className="grid gap-3 rounded-lg border border-stone-200 bg-white p-4" onSubmit={submit}>
        <label className="grid gap-1 text-sm">
          Name
          <input className="min-h-11 rounded border border-stone-300 px-3" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          Category
          <select className="min-h-11 rounded border border-stone-300 px-3" value={category} onChange={(event) => setCategory(event.target.value as typeof category)}>
            {categories.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Condition
          <select className="min-h-11 rounded border border-stone-300 px-3" value={condition} onChange={(event) => setCondition(event.target.value as typeof condition)}>
            {conditions.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Description
          <textarea className="min-h-24 rounded border border-stone-300 px-3 py-2" maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} />
        </label>
        <button className="min-h-11 rounded bg-emerald-800 px-4 text-white" type="submit">
          {editing ? "Save changes" : "List this tool"}
        </button>
      </form>
      {tools === undefined ? <p>Loading your listings…</p> : null}
      {tools?.length === 0 ? <p>You have not listed a tool yet.</p> : null}
      {tools?.map((tool) => (
        <ToolCard key={tool._id} name={tool.name} category={tool.category} condition={tool.condition}>
          <p className="mt-2 text-sm">{tool.active ? "Active" : "Removed"}</p>
          <div className="mt-3 flex gap-2">
            <ActionButton
              label="Edit"
              verdict={tool.actions.edit}
              onClick={() => {
                setEditing(tool._id);
                setName(tool.name);
                setCategory(tool.category);
                setCondition(tool.condition);
                setDescription(tool.description);
              }}
            />
            <ActionButton
              label="Remove"
              verdict={tool.actions.remove}
              onClick={async () => {
                if (!window.confirm(`Remove ${tool.name}?`)) return;
                setMessage(null);
                try {
                  await remove({ toolId: tool._id });
                } catch (error) {
                  setMessage(friendlyError(error));
                }
              }}
            />
          </div>
        </ToolCard>
      ))}
    </main>
  );
}
