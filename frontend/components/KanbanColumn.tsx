"use client";

import { Book, Status } from "@/lib/types";
import { Droppable, Draggable } from "@hello-pangea/dnd";
import { useState } from "react";
import BookCard from "./BookCard";

interface Props {
  status: Status;
  books: Book[];
  dragDisabled: boolean;
  onBookClick: (book: Book) => void;
}

export default function KanbanColumn({ status, books, onBookClick, dragDisabled }: Props) {
  const [showAllReading, setShowAllReading] = useState(false);
  const sectionId = `home-${status.toLowerCase().replaceAll(" ", "-")}`;
  const primary = status === "Reading" || status === "Up Next";
  const additionalReads = status === "Reading" ? Math.max(0, books.length - 1) : 0;
  const visibleBooks = additionalReads && !showAllReading ? books.slice(0, 1) : books;

  return (
    <section id={sectionId} aria-labelledby={`${sectionId}-heading`} className={`min-w-0 max-lg:rounded-xl max-lg:border max-lg:bg-muted/40`}>
      <div className={`flex items-baseline justify-between gap-2 border-b px-4 py-3 max-lg:border-inherit lg:border-border lg:px-0 lg:pt-0 ${primary ? "" : "lg:border-t lg:pt-4 lg:border-b-0"}`}>
        <h2 id={`${sectionId}-heading`} className={`font-[family-name:var(--font-serif)] text-xl font-semibold ${primary ? "lg:text-3xl" : "lg:text-2xl"}`}>{status}</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{books.length}</span>
      </div>
      <Droppable droppableId={status}>
        {(provided, snapshot) => (
          <div
            id={`${sectionId}-books`}
            ref={provided.innerRef}
            {...provided.droppableProps}
            className={`min-h-16 divide-y divide-border p-2 transition-colors lg:p-0 ${status === "Reading" ? "divide-y-0 lg:space-y-2 lg:pt-3" : ""} ${snapshot.isDraggingOver ? "rounded-md bg-accent ring-2 ring-inset ring-ring" : ""}`}
          >
            {books.length === 0 && (
              <p className="px-1 py-2 text-sm text-muted-foreground">
                {status === "Reading" ? "No books in progress" : status === "Up Next" ? "Your reading queue is empty" : `No ${status.toLowerCase()} books`}
              </p>
            )}
            {visibleBooks.map((book, index) => (
              <Draggable key={book.id} draggableId={String(book.id)} index={index} isDragDisabled={dragDisabled}>
                {(drag, snap) => (
                  <div
                    ref={drag.innerRef}
                    {...drag.draggableProps}
                    {...drag.dragHandleProps}
                    className={snap.isDragging ? "rounded-lg bg-card shadow-md" : ""}
                  >
                    <BookCard
                      book={book}
                      featured={status === "Reading" && index === 0}
                      queuePosition={status === "Up Next" ? index + 1 : undefined}
                      onClick={() => onBookClick(book)}
                    />
                  </div>
                )}
              </Draggable>
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
      {additionalReads > 0 && (
        <button
          type="button"
          aria-expanded={showAllReading}
          aria-controls={`${sectionId}-books`}
          className="min-h-11 px-4 text-left text-sm font-medium underline-offset-4 hover:underline lg:px-0"
          onClick={() => setShowAllReading(!showAllReading)}
        >
          {showAllReading ? "Show fewer books" : `Show ${additionalReads} more in Reading`}
        </button>
      )}
    </section>
  );
}
