"use client";

import { Book, Status, STATUS_COLUMN_COLORS } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Droppable, Draggable } from "@hello-pangea/dnd";
import BookCard from "./BookCard";

interface Props {
  status: Status;
  books: Book[];
  dragDisabled: boolean;
  onBookClick: (book: Book) => void;
}

export default function KanbanColumn({ status, books, onBookClick, dragDisabled }: Props) {
  const colorCls = STATUS_COLUMN_COLORS[status];

  return (
    <div className={`flex flex-col rounded-xl border ${colorCls} w-[85vw] sm:w-[280px] flex-shrink-0`}>
      <div className="px-4 py-3 border-b border-inherit flex items-center justify-between">
        <span className="font-semibold text-sm">{status}</span>
        <Badge variant="secondary" className="bg-white/80 dark:bg-white/10 border-0 text-[hsl(var(--foreground))]">{books.length}</Badge>
      </div>
      <Droppable droppableId={status}>
        {(provided, snapshot) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className={`flex-1 p-3 space-y-2 min-h-[120px] transition-colors ${snapshot.isDraggingOver ? "bg-[hsl(var(--primary))]/10" : ""}`}
          >
            {books.map((book, index) => (
              <Draggable key={book.id} draggableId={String(book.id)} index={index} isDragDisabled={dragDisabled}>
                {(drag, snap) => (
                  <div
                    ref={drag.innerRef}
                    {...drag.draggableProps}
                    {...drag.dragHandleProps}
                    className={snap.isDragging ? "opacity-75 rotate-1" : ""}
                  >
                    <BookCard book={book} onClick={() => onBookClick(book)} />
                  </div>
                )}
              </Draggable>
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
    </div>
  );
}
