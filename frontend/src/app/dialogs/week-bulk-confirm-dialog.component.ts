import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';

export interface WeekBulkConfirmDialogData {
  kind: 'copy' | 'clear';
  previousEntryCount: number;
}

@Component({
  selector: 'app-week-bulk-confirm-dialog',
  standalone: true,
  imports: [MatButtonModule, MatDialogModule],
  templateUrl: './week-bulk-confirm-dialog.component.html',
  styleUrl: './week-bulk-confirm-dialog.component.scss',
})
export class WeekBulkConfirmDialogComponent {
  private readonly dialogRef = inject(MatDialogRef<WeekBulkConfirmDialogComponent>);
  readonly data = inject<WeekBulkConfirmDialogData>(MAT_DIALOG_DATA);

  confirm(): void {
    this.dialogRef.close(true);
  }

  cancel(): void {
    this.dialogRef.close(false);
  }
}
