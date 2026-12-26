# bash film/render.sh  -> film/out/inkgacha-intro.mp4 (46 s, 1080p60). Needs the motion-toolkit renderer, ffmpeg and Python with numpy and scipy.
set -e
R="${RENDERER:-$HOME/.claude/skills/motion-toolkit/render.mjs}"; mkdir -p film/out; O=film/out
python film/audio.py $O/track.wav
P=(); for p in "0 16" "16 15" "31 15"; do set -- $p; node "$R" film/film.js $O/part-$1.mp4 --from $1 --seconds $2 --fps 60 & P+=($!); done
for x in "${P[@]}"; do wait $x; done
printf "file 'part-0.mp4'\nfile 'part-16.mp4'\nfile 'part-31.mp4'\n" > $O/list.txt
ffmpeg -y -loglevel error -f concat -i $O/list.txt -i $O/track.wav -map 0:v -map 1:a -c:v libx264 -preset slow -crf 21 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 256k -movflags +faststart $O/inkgacha-intro.mp4
ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames,duration -of compact $O/inkgacha-intro.mp4; ls -la $O
