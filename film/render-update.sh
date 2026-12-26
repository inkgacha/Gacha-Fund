# bash film/render-update.sh  -> film/out/inkgacha-first-cards.mp4 (24 s, 1080p60). Same needs as render.sh.
set -e
R="${RENDERER:-$HOME/.claude/skills/motion-toolkit/render.mjs}"; mkdir -p film/out; O=film/out
python film/update_audio.py $O/update.wav
P=(); for p in 0 8 16; do node "$R" film/film.js $O/up-$p.mp4 --dir update --from $p --seconds 8 --fps 60 & P+=($!); done
for x in "${P[@]}"; do wait $x; done
printf "file 'up-0.mp4'\nfile 'up-8.mp4'\nfile 'up-16.mp4'\n" > $O/up.txt
ffmpeg -y -loglevel error -f concat -i $O/up.txt -i $O/update.wav -map 0:v -map 1:a -c:v libx264 -preset slow -crf 21 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 256k -movflags +faststart $O/inkgacha-first-cards.mp4
ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames,duration -of compact $O/inkgacha-first-cards.mp4
