"use client";

import { useAction, useMutation, usePaginatedQuery } from "convex/react";
import { useState, type FormEvent } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { PackageOpen } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import { EmptyState } from "@/components/EmptyState";
import { LoadMore } from "@/components/LoadMore";
import { PhotoPicker } from "@/components/PhotoPicker";
import { ToolCard, categoryLabel } from "@/components/ToolCard";
import { ErrorAlert } from "@/components/ErrorAlert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fieldClass, labelClass } from "@/components/ui/field";
import { readError, type Refusal } from "@/lib/errors";
import { uploadPhoto, type PreparedPhoto } from "@/lib/toolPhoto";
import { useToday } from "@/lib/useToday";

const categories = ["power_tools", "garden", "kitchen", "camping", "other"] as const;
const conditions = ["new", "good", "fair", "worn"] as const;

export function ListingsClient() {
  const clock = useToday();
  const tools = usePaginatedQuery(api.tools.mine, clock ? { today: clock.today } : "skip", { initialNumItems: 24 });
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const generateUploadUrl = useMutation(api.tools.generateUploadUrl);
  const setToolImage = useAction(api.tools.setToolImage);
  const removeToolImage = useMutation(api.tools.removeToolImage);
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [removeCurrent, setRemoveCurrent] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);
  const [failure, setFailure] = useState<{ refusal: Refusal; lead?: string } | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<(typeof categories)[number]>("other");
  const [condition, setCondition] = useState<(typeof conditions)[number]>("good");
  const [description, setDescription] = useState("");

  const currentPhotoUrl = (editing && tools.results.find((tool) => tool._id === editing)?.image?.url) || null;

  function resetForm() {
    setEditing(null);
    setName("");
    setDescription("");
    setPhoto(null);
    setRemoveCurrent(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setFailure(null);
    try {
      setSaving("Saving…");
      let toolId: Id<"tools">;
      if (editing) {
        await update({ toolId: editing, name, category, condition, description });
        toolId = editing;
      } else {
        toolId = await create({ name, category, condition, description });
      }
      // Create and edit share one photo path: upload after the listing exists.
      if (photo) {
        setSaving("Uploading photo…");
        try {
          await uploadPhoto(toolId, photo.blob, { generateUploadUrl, setToolImage });
        } catch (error) {
          setFailure({ refusal: readError(error), lead: "The listing was saved, but the photo was not:" });
          return;
        }
      } else if (editing && removeCurrent) {
        await removeToolImage({ toolId });
      }
      resetForm();
    } catch (error) {
      setFailure({ refusal: readError(error) });
    } finally {
      setSaving(null);
    }
  }

  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold text-stone-900">My listings</h1>
      {failure ? <ErrorAlert {...failure} /> : null}
      <Card>
        <CardHeader>
          <CardTitle>{editing ? "Edit listing" : "List a tool"}</CardTitle>
        </CardHeader>
        <CardContent>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
            <label className={labelClass}>
              Name
              <input className={fieldClass} required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className={labelClass}>
              Category
              <select className={fieldClass} value={category} onChange={(event) => setCategory(event.target.value as typeof category)}>
                {categories.map((item) => (
                  <option key={item} value={item}>{categoryLabel(item)}</option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              Condition
              <select className={fieldClass} value={condition} onChange={(event) => setCondition(event.target.value as typeof condition)}>
                {conditions.map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </label>
            <label className={`${labelClass} sm:col-span-2`}>
              Description
              <textarea className={`${fieldClass} min-h-24 py-2`} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <PhotoPicker
              value={photo}
              onChange={setPhoto}
              currentUrl={currentPhotoUrl}
              removeCurrent={removeCurrent}
              onRemoveCurrentChange={setRemoveCurrent}
              disabled={saving !== null}
            />
            <Button variant="primary" type="submit" className="sm:col-span-2 sm:w-fit" disabled={saving !== null}>
              {saving ?? (editing ? "Save changes" : "List this tool")}
            </Button>
          </form>
        </CardContent>
      </Card>
      {tools.status === "LoadingFirstPage" ? <p className="text-stone-700">Loading your listings…</p> : null}
      {tools.status === "Exhausted" && tools.results.length === 0 ? <EmptyState icon={PackageOpen} title="You have not listed a tool yet." /> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tools.results.map((tool) => (
          <ToolCard key={tool._id} name={tool.name} category={tool.category} condition={tool.condition} image={tool.image} status={tool.active ? "active" : "removed"}>
            <div className="mt-auto flex flex-wrap items-start gap-3">
              <ActionButton
                label="Edit"
                verdict={tool.actions.edit}
                onClick={() => {
                  setEditing(tool._id);
                  setPhoto(null);
                  setRemoveCurrent(false);
                  setName(tool.name);
                  setCategory(tool.category);
                  setCondition(tool.condition);
                  setDescription(tool.description);
                }}
              />
              <ActionButton
                danger
                label="Remove"
                verdict={tool.actions.remove}
                onClick={async () => {
                  if (!window.confirm(`Remove ${tool.name}?`)) return;
                  setFailure(null);
                  try {
                    await remove({ toolId: tool._id });
                  } catch (error) {
                    setFailure({ refusal: readError(error) });
                  }
                }}
              />
            </div>
          </ToolCard>
        ))}
      </div>
      <LoadMore status={tools.status} loadMore={tools.loadMore} />
    </main>
  );
}
