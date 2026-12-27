#!/bin/bash

# Check for changes
if [ -n "$(git status --porcelain)" ]; then
    echo "Changes detected."

    # Stage changes
    git add .

    # Commit changes with a message
    commit_message="Auto-commit: Changes detected on $(date)"
    git commit -m "$commit_message"

    # Push changes to the remote repository
    git push
    echo "Changes pushed to GitHub."
else
    echo "No changes detected."
fi