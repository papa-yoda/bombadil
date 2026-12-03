"use client";

import { reorderBooks, updateBookStatus } from "@/lib/api";
import { BOARD_STATUSES, Book, Status } from "@/lib/types";
import { DragDropContext, DropResult } from "@hello-pangea/dnd";
import KanbanColumn from "./KanbanColumn";
import { Dispatch, SetStateAction, useState } from "react";

const STATUS_STACKS = [["Reading", "Paused"], ["Up Next", "Finished"]] as const;

interface Props {
  books: Book[];
  onBooksChange: Dispatch<SetStateAction<Book[]>>;
  reorderEnabled: boolean;
  gridClassName: string;
  onBookClick: (book: Book) => void;
}

function sortColumn(books: Book[], status: Status): Book[] {
  if (status === "Finished") {
    return [...books].sort((a, b) => {
      const da = a.date_finished ?? "";
      const db = b.date_finished ?? "";
      return db.localeCompare(da);
    });
  }
  if (status === "Up Next") {
    return [...books].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  }
  return books;
}

export default function KanbanBoard({ books, onBooksChange, onBookClick, reorderEnabled, gridClassName }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byStatus = BOARD_STATUSES.reduce<Record<Status, Book[]>>(
    (acc, s) => ({ ...acc, [s]: sortColumn(books.filter((b) => b.status === s), s) }),
    {} as Record<Status, Book[]>
  );

  const onDragEnd = async (result: DropResult) => {
    if (!result.destination || saving || !reorderEnabled) return;
    const source = result.source;
    const destination = result.destination;
    const sourceStatus = source.droppableId as Status;
    const destinationStatus = destination.droppableId as Status;
    if (sourceStatus === destinationStatus && (sourceStatus !== "Up Next" || source.index === destination.index)) return;

    setSaving(true);
    setError(null);
    try {
      const bookId = Number(result.draggableId);
      if (destinationStatus === "Up Next") {
        const order = byStatus["Up Next"].map((book) => book.id).filter((id) => id !== bookId);
        order.splice(destination.index, 0, bookId);
        let updated: Book | undefined;
        if (sourceStatus === destinationStatus) {
          await reorderBooks(order);
        } else {
          updated = await updateBookStatus(bookId, destinationStatus, destination.index);
        }
        const positions = new Map(order.map((id, index) => [id, index]));
        onBooksChange((current) => current.map((book) => {
          if (updated?.id === book.id) return updated;
          const position = positions.get(book.id);
          return position == null ? book : { ...book, sort_order: position };
        }));
      } else {
        const updated = await updateBookStatus(bookId, destinationStatus);
        onBooksChange((current) => current.map((book) => book.id === updated.id ? updated : book));
      }
    } catch {
      setError("Could not save the move. Try dragging the book again, or reload the board if the queue changed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
      <div className={gridClassName}>
        {STATUS_STACKS.map(([firstStatus, secondStatus]) => (
          <div key={firstStatus} className="grid min-w-0 content-start gap-5 lg:gap-8">
            {[firstStatus, secondStatus].map((status) => (
              <KanbanColumn
                key={status}
                status={status}
                books={byStatus[status]}
                onBookClick={onBookClick}
                dragDisabled={!reorderEnabled || saving}
              />
            ))}
          </div>
        ))}
      </div>
    </DragDropContext>
  );
}
