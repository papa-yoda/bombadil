"use client";

import { reorderBooks, updateBookStatus } from "@/lib/api";
import { BOARD_STATUSES, Book, Status } from "@/lib/types";
import { DragDropContext, DropResult } from "@hello-pangea/dnd";
import KanbanColumn from "./KanbanColumn";
import { Dispatch, SetStateAction, useState } from "react";

interface Props {
  books: Book[];
  onBooksChange: Dispatch<SetStateAction<Book[]>>;
  reorderEnabled: boolean;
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
    return [...books].sort((a, b) => a.sort_order - b.sort_order);
  }
  return books;
}

export default function KanbanBoard({ books, onBooksChange, onBookClick, reorderEnabled }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byStatus = BOARD_STATUSES.reduce<Record<Status, Book[]>>(
    (acc, s) => ({ ...acc, [s]: sortColumn(books.filter((b) => b.status === s), s) }),
    {} as Record<Status, Book[]>
  );

  const changeStatus = async (bookId: number, status: Status) => {
    const updated = await updateBookStatus(bookId, status);
    onBooksChange((current) => current.map((book) => book.id === updated.id ? updated : book));
  };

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
      if (sourceStatus === destinationStatus) {
        const column = [...byStatus["Up Next"]];
        const [moved] = column.splice(source.index, 1);
        column.splice(destination.index, 0, moved);
        const order = column.map((book) => book.id);
        await reorderBooks(order);
        const positions = new Map(order.map((id, index) => [id, index]));
        onBooksChange((current) => current.map((book) => {
          const position = positions.get(book.id);
          return position == null ? book : { ...book, sort_order: position };
        }));
      } else {
        await changeStatus(Number(result.draggableId), destinationStatus);
      }
    } catch {
      setError("Could not update the reading order. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
      <div className="flex gap-4 overflow-x-auto pb-4 items-start">
        {BOARD_STATUSES.map((status) => (
          <KanbanColumn
            key={status}
            status={status}
            books={byStatus[status]}
            onBookClick={onBookClick}
            dragDisabled={!reorderEnabled || saving}
          />
        ))}
      </div>
    </DragDropContext>
  );
}
